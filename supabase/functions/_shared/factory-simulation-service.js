/**
 * Adaptador somente de leitura entre Supabase e o simulador puro.
 *
 * Pedidos aprovados entram sempre na fila firme. Orçamentos entram apenas
 * quando seus IDs são pedidos explicitamente no cenário. Ordens já iniciadas
 * não são reprogramadas; suas alocações permanecem como capacidade ocupada.
 */
import { buildCalendarDays } from "./calendar.js";
import { addDays, normalizeDate } from "./date-utils.js";
import { validateEngineeringParameters } from "./engineering-domain.js";
import { simulateProject } from "./project-domain.js";
import { buildDailyProductionSteps } from "./production-phases.js";

export class FactorySimulationError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = "FactorySimulationError";
    this.status = status;
  }
}

function checked(result, message) {
  if (result.error) throw new FactorySimulationError(`${message}: ${result.error.message}`, 500);
  return result.data ?? [];
}

function engineeringVersionFromRow(row) {
  return {
    id: row.id,
    version: Number(row.version_number),
    parameters: validateEngineeringParameters({
      preparationWorkdays: row.preparation_workdays,
      readyMoldPreparationWorkdays: row.ready_mold_preparation_workdays,
      castingWorkdays: row.casting_workdays,
      curingCalendarDays: row.curing_calendar_days,
      finishingWorkdays: row.finishing_workdays,
      maxCastingsPerWorkday: row.max_castings_per_workday,
      maximumOrderCalendarDays: row.maximum_order_calendar_days,
      castingStartTime: String(row.casting_start_time).slice(0, 5),
      concreteDensityKgM3: row.concrete_density_kg_m3,
    }),
  };
}

function localDate(instant, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

function selectedIds(input) {
  const ids = input.orderIds ?? (input.orderId ? [input.orderId] : []);
  if (!Array.isArray(ids) || ids.length > 30 || ids.some((id) => typeof id !== "string" || !id.trim())) {
    throw new FactorySimulationError("Informe até 30 identificadores de pedidos válidos.", 400);
  }
  const unique = [...new Set(ids.map((id) => id.trim()))];
  if (unique.length !== ids.length) throw new FactorySimulationError("Não repita pedidos na simulação.", 400);
  return unique;
}

async function fixedReservations({ db, organizationId, today }) {
  // Unidades preservadas consomem minutos independentemente de alocação física.
  const units = checked(await db.from("production_orders")
    .select("id, order_id, planned_cast_date, production_minutes_snapshot, status")
    .eq("organization_id", organizationId).gte("planned_cast_date", today)
    .in("status", ["planned", "in_progress", "done", "pronta", "scrapped"]).limit(10000),
    "Não foi possível ler a carga de produção");
  const withdrawn = checked(await db.from("withdrawn_unit_form_events")
    .select("source_unit_id, scheduled_date, production_minutes_snapshot")
    .eq("organization_id", organizationId).eq("casting_completed", true)
    .gte("scheduled_date", today).limit(10000), "Não foi possível ler concretagens retiradas");
  const capacityEvents = checked(await db.from("production_capacity_events")
    .select("source_unit_id, scheduled_date, production_minutes_snapshot")
    .eq("organization_id", organizationId).gte("scheduled_date", today).limit(10000),
    "Não foi possível ler a capacidade já consumida");
  const withdrawnByUnit = new Map([...withdrawn, ...capacityEvents].map((event) => [event.source_unit_id, event]));
  return { units, withdrawn: [...withdrawnByUnit.values()] };
}

/**
 * Pedidos da fila com produção iniciada: unidade, etapa, posição ou programação
 * em andamento, ou o próprio pedido já em produção. Eles não são replanejados.
 */
export async function readStartedOrderIds({ db, organizationId, candidateOrders }) {
  const candidateIds = candidateOrders.map((order) => order.id);
  const [unitsResult, startedSchedulesResult] = candidateIds.length ? await Promise.all([
    db.from("production_orders").select("id, order_id, status").eq("organization_id", organizationId)
      .in("order_id", candidateIds).limit(10000),
    db.from("production_schedules").select("order_id").eq("organization_id", organizationId)
      .in("order_id", candidateIds).in("status", ["in_progress", "done"]).limit(10000),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  const productionUnits = checked(unitsResult, "Não foi possível verificar produção iniciada");
  const unitIds = productionUnits.map((unit) => unit.id);
  const [startedStepsResult, startedAllocationsResult] = unitIds.length ? await Promise.all([
    db.from("production_order_steps").select("production_order_id").eq("organization_id", organizationId)
      .in("production_order_id", unitIds).in("status", ["in_progress", "done"]).limit(10000),
    db.from("allocations").select("production_order_id").eq("organization_id", organizationId)
      .in("production_order_id", unitIds).in("status", ["in_progress", "done"]).limit(10000),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  const startedUnitIds = new Set([
    ...productionUnits.filter((unit) => ["in_progress", "done", "pronta", "scrapped"].includes(unit.status)).map((unit) => unit.id),
    ...checked(startedStepsResult, "Não foi possível verificar etapas iniciadas").map((step) => step.production_order_id),
    ...checked(startedAllocationsResult, "Não foi possível verificar posições ocupadas").map((allocation) => allocation.production_order_id),
  ]);
  return [...new Set([
    ...productionUnits.filter((unit) => startedUnitIds.has(unit.id)).map((unit) => unit.order_id),
    ...checked(startedSchedulesResult, "Não foi possível verificar produção iniciada").map((schedule) => schedule.order_id),
    ...candidateOrders.filter((order) => order.status === "em_producao").map((order) => order.id),
  ])];
}

/**
 * overrides.exceptions troca as exceções lidas do banco (atividade ainda não gravada);
 * overrides.reservedUnits troca a reserva lida do banco das unidades informadas
 * ({ id, castDate, productionMinutes }), inclusive as que estavam com data passada
 * e foram adiadas para dias futuros; overrides.extraLoads ({ date, minutes })
 * reserva carga que existe na programação gravada sem unidade correspondente;
 * overrides.calendarDays troca os dias calculados pelos informados (por data),
 * como os dias gravados fora da atividade; overrides.fixedOrderIds lista pedidos
 * fora da fila com produção iniciada, cujas unidades planejadas continuam no
 * banco e por isso também reservam o dia.
 */
export async function simulateProductionOrders({ db, organizationId, input = {}, now = new Date(), overrides = {} }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new FactorySimulationError("Envie um objeto JSON com os pedidos a simular.", 400);
  }
  const requestedIds = selectedIds(input);
  const revisionResult = await db.from("factory_plan_revisions")
    .select("revision").eq("organization_id", organizationId).maybeSingle();
  if (revisionResult.error) throw new FactorySimulationError("Não foi possível conferir a versão do Planejamento.", 500);
  const sourceRevision = Number(revisionResult.data?.revision);
  if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1) {
    throw new FactorySimulationError("A versão do Planejamento não foi inicializada.", 500);
  }

  const [ordersResult, settingsResult, rulesResult, orgResult] = await Promise.all([
    db.from("orders")
      .select("id, order_number, status, start_date, requested_due_date, approved_at, created_at, is_active, engineering_parameter_version_id")
      .eq("organization_id", organizationId).eq("is_active", true)
      .in("status", ["orcamento", "aprovado", "em_producao", "atrasado"])
      .limit(1000),
    db.from("calendar_settings")
      .select("default_capacity_minutes, planning_horizon_days")
      .eq("organization_id", organizationId).maybeSingle(),
    db.from("calendar_working_rules")
      .select("weekday, is_working, capacity_minutes")
      .eq("organization_id", organizationId),
    db.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
  ]);
  const allOrders = checked(ordersResult, "Não foi possível ler os pedidos");
  const organization = checked(orgResult, "Não foi possível ler a unidade");
  const timeZone = organization.timezone || "America/Sao_Paulo";
  const settingsRow = checked(settingsResult, "Não foi possível ler o calendário");
  const settings = Array.isArray(settingsRow) ? { default_capacity_minutes: 480 } : settingsRow;
  const rules = checked(rulesResult, "Não foi possível ler os dias úteis");
  const selected = new Set(requestedIds);
  if (requestedIds.some((id) => !allOrders.some((order) => order.id === id))) {
    throw new FactorySimulationError("Um pedido selecionado não existe ou está encerrado.", 404);
  }
  const candidateOrders = allOrders.filter((order) =>
    ["aprovado", "em_producao", "atrasado"].includes(order.status) || selected.has(order.id)
  );
  if (!candidateOrders.length && input.allowEmpty !== true) throw new FactorySimulationError("Não há pedidos para simular.");
  if (candidateOrders.length > 30) throw new FactorySimulationError("A fila contém mais de 30 pedidos; reduza o cenário.", 422);

  const startedOrderIds = await readStartedOrderIds({ db, organizationId, candidateOrders });
  if (requestedIds.some((id) => startedOrderIds.includes(id))) {
    throw new FactorySimulationError("Pedido com produção iniciada não pode ser reprogramado neste cenário.", 409);
  }
  const schedulableOrders = candidateOrders.filter((order) => !startedOrderIds.includes(order.id)).map((order) =>
    input.orderId === order.id && input.startDate ? {
      ...order, start_date: normalizeDate(input.startDate, "início da simulação"),
      requested_due_date: Object.hasOwn(input, "requestedDueDate")
        ? (input.requestedDueDate ? normalizeDate(input.requestedDueDate, "prazo da simulação") : null)
        : order.requested_due_date,
    } : order
  );
  if (!schedulableOrders.length && input.allowEmpty !== true) {
    throw new FactorySimulationError("Todos os pedidos da fila já iniciaram produção.", 409);
  }
  const orderIds = schedulableOrders.map((order) => order.id);
  const referencedParameterVersionIds = [...new Set(schedulableOrders
    .map((order) => order.engineering_parameter_version_id)
    .filter(Boolean))];
  const [parameterVersionsResult, currentParameterVersionResult] = await Promise.all([
    referencedParameterVersionIds.length
      ? db.from("engineering_parameter_versions")
        .select("id, version_number, preparation_workdays, ready_mold_preparation_workdays, casting_workdays, curing_calendar_days, finishing_workdays, max_castings_per_workday, maximum_order_calendar_days, casting_start_time, concrete_density_kg_m3")
        .eq("organization_id", organizationId)
        .in("id", referencedParameterVersionIds)
      : Promise.resolve({ data: [], error: null }),
    db.from("engineering_parameter_versions")
      .select("id, version_number, preparation_workdays, ready_mold_preparation_workdays, casting_workdays, curing_calendar_days, finishing_workdays, max_castings_per_workday, maximum_order_calendar_days, casting_start_time, concrete_density_kg_m3")
      .eq("organization_id", organizationId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const parameterVersions = checked(parameterVersionsResult, "Não foi possível ler as versões de Engenharia")
    .map(engineeringVersionFromRow);
  checked(currentParameterVersionResult, "Não foi possível ler a versão atual de Engenharia");
  // maybeSingle devolve null sem versão; checked() o trocaria por [].
  const currentParameterVersionRow = currentParameterVersionResult.data;
  if (!currentParameterVersionRow) {
    throw new FactorySimulationError("Os parâmetros de Engenharia ainda não foram inicializados.", 409);
  }
  const currentParameterVersion = engineeringVersionFromRow(currentParameterVersionRow);
  const parametersById = new Map(parameterVersions.map((entry) => [entry.id, entry]));
  const versionForOrder = new Map();
  for (const order of schedulableOrders) {
    const version = order.engineering_parameter_version_id
      ? parametersById.get(order.engineering_parameter_version_id)
      : currentParameterVersion;
    if (!version) {
      throw new FactorySimulationError(`A versão de Engenharia do pedido ${order.order_number} não existe para esta organização.`, 409);
    }
    versionForOrder.set(order.id, version);
  }
  const today = localDate(now, timeZone);
  const dates = schedulableOrders.map((order) => order.start_date > today ? order.start_date : today).sort();
  const startDate = dates[0] || today;
  const endDate = addDays(dates.at(-1) || today, 740);

  const [itemsResult, exceptionsResult, adjustmentsResult, reservations] = await Promise.all([
    orderIds.length ? db.from("order_items")
      .select("id, order_id, piece_type_id, quantity, sequence, production_minutes_snapshot, mold_ready")
      .eq("organization_id", organizationId).in("order_id", orderIds)
      .order("sequence", { ascending: true }).limit(10000)
      : Promise.resolve({ data: [], error: null }),
    Array.isArray(overrides.exceptions)
      ? Promise.resolve({
        data: overrides.exceptions.filter((exception) => exception.is_active !== false
          && exception.start_date <= endDate && exception.end_date >= startDate),
        error: null,
      })
      : db.from("calendar_exceptions")
        .select("id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, is_active, updated_at")
        .eq("organization_id", organizationId).eq("is_active", true)
        .lte("start_date", endDate).gte("end_date", startDate),
    orderIds.length ? db.from("delay_adjustments")
      .select("order_id, reason, occurred_on, impact_days")
      .eq("organization_id", organizationId).in("order_id", orderIds)
      .order("occurred_on", { ascending: true }).limit(10000)
      : Promise.resolve({ data: [], error: null }),
    fixedReservations({ db, organizationId, today }),
  ]);
  const items = checked(itemsResult, "Não foi possível ler os itens");
  const exceptions = checked(exceptionsResult, "Não foi possível ler as exceções");
  const adjustments = checked(adjustmentsResult, "Não foi possível ler ajustes de prazo");
  const orderIdsWithItems = new Set(items.map((item) => item.order_id));
  const selectedWithoutItems = requestedIds.find((id) => !orderIdsWithItems.has(id));
  if (selectedWithoutItems) {
    throw new FactorySimulationError("Inclua ao menos um item no orçamento antes de simulá-lo.", 422);
  }
  const pieceIds = [...new Set(items.map((item) => item.piece_type_id))];
  const piecesResult = pieceIds.length ? await db.from("piece_types")
    .select("id, piece_kind, dimension_x_cm, dimension_y_cm, dimension_z_cm, production_minutes_per_unit, custom_fields")
    .eq("organization_id", organizationId).in("id", pieceIds) : { data: [], error: null };
  const pieceById = new Map(checked(piecesResult, "Não foi possível ler tipos de peça").map((piece) => [piece.id, piece]));
  const itemsByOrder = new Map();
  for (const item of items) {
    const piece = pieceById.get(item.piece_type_id);
    if (!piece) throw new FactorySimulationError("Um item da fila aponta para tipo de peça inexistente.", 409);
    const list = itemsByOrder.get(item.order_id) || [];
    list.push({
      ...item,
      pieceKind: piece.piece_kind,
      moldReady: item.mold_ready === true,
      channelGeometry: piece.custom_fields?.channelGeometry,
      productionMinutesSnapshot: Number(item.production_minutes_snapshot) > 0
        ? Number(item.production_minutes_snapshot)
        : Number(piece.production_minutes_per_unit),
      dimensionXcm: piece.dimension_x_cm,
      dimensionYcm: piece.dimension_y_cm,
      dimensionZcm: piece.dimension_z_cm,
    });
    itemsByOrder.set(item.order_id, list);
  }
  const adjustmentsByOrder = new Map();
  for (const adjustment of adjustments) {
    const list = adjustmentsByOrder.get(adjustment.order_id) || [];
    list.push({
      reason: adjustment.reason,
      occurredOn: adjustment.occurred_on,
      impactDays: Number(adjustment.impact_days),
    });
    adjustmentsByOrder.set(adjustment.order_id, list);
  }
  const computedDays = buildCalendarDays({ startDate, endDate, settings, rules, exceptions });
  const givenDays = Array.isArray(overrides.calendarDays)
    ? new Map(overrides.calendarDays.map((day) => [day.date, day]))
    : null;
  const calendarDays = givenDays ? computedDays.map((day) => givenDays.get(day.date) || day) : computedDays;
  const reservedOverride = Array.isArray(overrides.reservedUnits) ? overrides.reservedUnits : [];
  const overriddenUnitIds = new Set(reservedOverride.map((unit) => unit.id));
  const extraLoads = Array.isArray(overrides.extraLoads) ? overrides.extraLoads : [];
  const fixedOrderIds = new Set([
    ...startedOrderIds,
    ...(Array.isArray(overrides.fixedOrderIds) ? overrides.fixedOrderIds : []),
  ]);
  const scenario = simulateProject({
    calendarDays,
    existingReservations: [
      ...reservations.units.filter((unit) => !overriddenUnitIds.has(unit.id))
        .filter((unit) => fixedOrderIds.has(unit.order_id) || unit.status !== "planned")
        .map((unit) => ({ scheduledDate: unit.planned_cast_date, productionMinutesSnapshot: unit.production_minutes_snapshot, status: "done" })),
      ...reservedOverride.filter((unit) => unit.castDate >= today)
        .map((unit) => ({ scheduledDate: unit.castDate, productionMinutesSnapshot: unit.productionMinutes, status: "done" })),
      ...extraLoads.filter((load) => load.date >= today && Number(load.minutes) > 0)
        .map((load) => ({ scheduledDate: load.date, productionMinutesSnapshot: Number(load.minutes), status: "done" })),
      ...reservations.withdrawn.filter((event) => !overriddenUnitIds.has(event.source_unit_id)
        && !reservations.units.some((unit) => unit.id === event.source_unit_id))
        .map((event) => ({ scheduledDate: event.scheduled_date, productionMinutesSnapshot: event.production_minutes_snapshot, status: "done" })),
    ],
    earliestSchedulingDate: today,
    orders: schedulableOrders.filter((order) => orderIdsWithItems.has(order.id)).map((order) => ({
      ...order,
      items: itemsByOrder.get(order.id) || [],
      delayAdjustments: adjustmentsByOrder.get(order.id) || [],
      engineeringParameterVersionId: versionForOrder.get(order.id).id,
      engineeringParameterVersion: versionForOrder.get(order.id).version,
      engineeringParameters: versionForOrder.get(order.id).parameters,
    })),
  });

  const itemById = new Map(items.map((item) => [item.id, item]));
  const orderPlanById = new Map(scenario.orders.map((entry) => [entry.orderId, entry]));
  for (const order of scenario.orders) {
    for (const unit of order.units) {
      const item = itemById.get(unit.itemId);
      const orderPlan = orderPlanById.get(item?.order_id);
      const curingDays = Number(unit.curingDays);
      const phases = buildDailyProductionSteps({
        castDate: unit.castDate,
        finishDate: unit.finishDate,
        productionMinutes: unit.productionMinutesSnapshot,
        preparationDates: unit.preparationDates,
        calendarDays,
        curingDays,
        timeZone,
        castStartTime: unit.castingStartTime,
        preparationWorkdays: unit.preparationWorkdays ?? orderPlan?.engineeringParameters.preparationWorkdays,
      });
      Object.assign(unit, {
        curingDays,
        productionMinutesSnapshot: unit.productionMinutesSnapshot,
        plannedEndDate: unit.finishDate,
        ...phases,
        // Datas civis para calendário; steps mantêm os horários validados no banco.
        cureStartDate: addDays(unit.castDate, 1),
        cureEndDate: addDays(unit.castDate, curingDays),
      });
    }
  }

  const revisionAfter = await db.from("factory_plan_revisions")
    .select("revision").eq("organization_id", organizationId).maybeSingle();
  if (revisionAfter.error) throw new FactorySimulationError("Não foi possível validar os dados do Planejamento.", 500);
  if (Number(revisionAfter.data?.revision) !== sourceRevision) {
    throw new FactorySimulationError("Os dados do Planejamento mudaram durante o cálculo. Atualize a simulação.", 409);
  }

  return {
    ...scenario,
    timeZone,
    selectedOrderIds: requestedIds,
    fixedStartedOrderCount: startedOrderIds.length,
    generatedAt: new Date().toISOString(),
    commitContext: { sourceRevision, calendarDays, timeZone },
  };
}

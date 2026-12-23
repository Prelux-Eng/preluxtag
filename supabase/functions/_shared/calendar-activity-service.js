/*
 * Grava ou remove uma atividade do calendário levando a produção junto.
 *
 * 1. Monta o calendário novo com a atividade (ainda sem gravar nada). Só os
 *    dias da atividade mudam; os demais seguem como estão gravados.
 * 2. Adia as unidades dos pedidos com produção iniciada (calendar-shift.js).
 * 3. Simula a fila aprovada que ainda não começou sobre esse calendário,
 *    reservando as datas já adiadas.
 * 4. Envia tudo para apply_calendar_activity, que grava numa transação e
 *    recusa se o Planejamento mudou no meio do cálculo.
 *
 * Se a fila não puder ser simulada por causa dos dados (mais de 30 pedidos,
 * Engenharia ausente...), a atividade ainda é gravada: as peças de toda a fila
 * são adiadas como as dos pedidos iniciados e a resposta avisa que a fila não
 * foi replanejada. Falha de leitura ou erro inesperado não grava nada.
 */
import { buildCalendarDays } from "./calendar.js";
import { CalendarShiftError, planCalendarShifts } from "./calendar-shift.js";
import { addDays, dateRange, PlannerError } from "./date-utils.js";
import { EngineeringValidationError } from "./engineering-domain.js";
import { persistEstimatedDueDates, persistencePayload } from "./factory-plan-service.js";
import { FactorySimulationError, readStartedOrderIds, simulateProductionOrders } from "./factory-simulation-service.js";
import { dateInTimeZone } from "./production-phases.js";

const HORIZON_DAYS = 740;
const ACTIVE_QUEUE = ["aprovado", "em_producao", "atrasado"];
const LOAD_STATUSES = ["planned", "in_progress", "done"];
const INACTIVE_UNIT = new Set(["cancelled", "scrapped"]);
const RESERVED_STATUSES = new Set(["planned", "in_progress", "done", "pronta", "scrapped"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXCEPTION_FIELDS = "id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, notes, is_active, updated_at";
const CONFLICT_MESSAGE = "Os dados do Planejamento mudaram enquanto a atividade era calculada. Tente novamente.";

async function rows(query, message) {
  const { data, error } = await query;
  if (error) throw new CalendarShiftError(`${message}: ${error.message}`, 500);
  return data ?? null;
}

async function list(query, message) {
  return (await rows(query, message)) || [];
}

/** Lê em páginas para não perder linhas além do limite do PostgREST. */
async function allRows(build, message) {
  const result = [];
  for (let offset = 0; offset < 100_000; offset += 1000) {
    const page = await list(build().range(offset, offset + 999), message);
    result.push(...page);
    if (page.length < 1000) return result;
  }
  throw new CalendarShiftError(`${message}: há linhas demais.`, 500);
}

async function inChunks(ids, build, message) {
  const result = [];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    result.push(...await allRows(() => build(chunk), message));
  }
  return result;
}

function shiftStartFromConstant(value) {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0 || hours >= 24) return "08:00";
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  return `${String(whole).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function minDate(...dates) {
  return dates.filter(Boolean).sort()[0];
}

function maxDate(...dates) {
  return dates.filter(Boolean).sort().at(-1);
}

function rpcError(error) {
  if (error.code === "40001") return new CalendarShiftError(CONFLICT_MESSAGE, 409);
  if (error.code === "P0002") return new CalendarShiftError(error.message || "Atividade não encontrada.", 404);
  return new CalendarShiftError(error.message || "Não foi possível gravar a atividade no calendário.", 422);
}

async function readRevision(db, organizationId) {
  const row = await rows(db.from("factory_plan_revisions").select("revision")
    .eq("organization_id", organizationId).maybeSingle(), "Não foi possível ler a revisão do Planejamento");
  const revision = Number(row?.revision);
  if (!Number.isSafeInteger(revision)) throw new CalendarShiftError("A revisão do Planejamento não foi inicializada.", 500);
  return revision;
}

/** Erros de dados da fila: a atividade é gravada sem replanejar a fila. */
function isQueueDataError(error) {
  return (error instanceof FactorySimulationError || error instanceof EngineeringValidationError
    || error instanceof PlannerError) && [409, 422].includes(error.status);
}

async function startedIdsOf(db, organizationId, orders) {
  const started = new Set();
  // Até 30 pedidos por leitura, como no simulador, para não alongar demais a consulta.
  for (let index = 0; index < orders.length; index += 30) {
    try {
      const ids = await readStartedOrderIds({ db, organizationId, candidateOrders: orders.slice(index, index + 30) });
      for (const id of ids) started.add(id);
    } catch (error) {
      throw new CalendarShiftError(error.message, error.status || 500);
    }
  }
  return started;
}

/**
 * @param {object} input
 * @param {"save"|"delete"} input.mode
 * @param {string|null} input.activityId id existente (edição ou remoção) ou null para criar.
 * @param {object|null} input.record campos validados da atividade (modo save).
 */
export async function applyCalendarActivity({
  db,
  organizationId,
  mode,
  activityId = null,
  record = null,
  now = new Date(),
  newId = () => crypto.randomUUID(),
}) {
  if (!["save", "delete"].includes(mode)) throw new CalendarShiftError("Ação de calendário inválida.", 400);
  if (activityId && !UUID_RE.test(activityId)) throw new CalendarShiftError("Atividade não encontrada.", 404);
  const expectedRevision = await readRevision(db, organizationId);

  const [organization, settings, rules, constants, latestVersion, activeExceptions, current] = await Promise.all([
    rows(db.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(), "Não foi possível ler a unidade"),
    rows(db.from("calendar_settings").select("default_capacity_minutes, planning_horizon_days")
      .eq("organization_id", organizationId).maybeSingle(), "Não foi possível ler o calendário"),
    list(db.from("calendar_working_rules").select("weekday, is_working, capacity_minutes")
      .eq("organization_id", organizationId), "Não foi possível ler os dias úteis"),
    list(db.from("calculation_constants").select("constant_key, numeric_value, unit")
      .eq("organization_id", organizationId).eq("constant_key", "casting_start_hour"), "Não foi possível ler o horário do turno"),
    rows(db.from("engineering_parameter_versions")
      .select("id, preparation_workdays, finishing_workdays, casting_start_time")
      .eq("organization_id", organizationId).order("version_number", { ascending: false }).limit(1).maybeSingle(),
    "Não foi possível ler a Engenharia"),
    allRows(() => db.from("calendar_exceptions").select(EXCEPTION_FIELDS)
      .eq("organization_id", organizationId).eq("is_active", true).order("id"), "Não foi possível ler as atividades"),
    activityId
      ? rows(db.from("calendar_exceptions").select(EXCEPTION_FIELDS)
        .eq("organization_id", organizationId).eq("id", activityId).maybeSingle(), "Não foi possível ler a atividade")
      : Promise.resolve(null),
  ]);
  if (activityId && !current) throw new CalendarShiftError("Atividade não encontrada.", 404);
  const timeZone = organization?.timezone || "America/Sao_Paulo";
  const today = dateInTimeZone(now.toISOString(), timeZone);
  const id = activityId || newId();
  const exceptions = activeExceptions.filter((exception) => exception.id !== id);
  if (mode === "save") exceptions.push({ id, ...record, is_active: true, updated_at: now.toISOString() });

  // Fila aprovada, quais pedidos já começaram e as peças de todos eles.
  const queueOrders = await allRows(() => db.from("orders")
    .select("id, order_number, status, start_date, engineering_parameter_version_id")
    .eq("organization_id", organizationId).eq("is_active", true).in("status", ACTIVE_QUEUE).order("id"),
  "Não foi possível ler os pedidos");
  const queueIds = new Set(queueOrders.map((order) => order.id));
  const startedIds = await startedIdsOf(db, organizationId, queueOrders);
  const units = queueOrders.length ? await inChunks([...queueIds], (ids) =>
    db.from("production_orders")
      .select("id, order_id, order_item_id, unit_sequence, planned_cast_date, planned_finish_date, curing_days, production_minutes_snapshot, preparation_group_key, preparation_workdays, status")
      .eq("organization_id", organizationId).in("order_id", ids).order("id"),
  "Não foi possível ler as peças da fila") : [];
  const steps = units.length ? await inChunks(units.map((unit) => unit.id), (ids) =>
    db.from("production_order_steps")
      .select("id, production_order_id, step_kind, sequence, status, planned_start_at, planned_end_at, duration_minutes")
      .eq("organization_id", organizationId).in("production_order_id", ids).order("id"),
  "Não foi possível ler as etapas da fila") : [];
  const versionIds = [...new Set(queueOrders.map((order) => order.engineering_parameter_version_id).filter(Boolean))];
  const versions = versionIds.length ? await list(db.from("engineering_parameter_versions")
    .select("id, preparation_workdays, finishing_workdays, casting_start_time")
    .eq("organization_id", organizationId).in("id", versionIds), "Não foi possível ler a Engenharia dos pedidos") : [];
  const versionById = new Map(versions.map((version) => [version.id, version]));
  const constantStart = constants.find((row) => row.unit === "h")?.numeric_value;

  const stepsByUnit = new Map();
  for (const step of steps) {
    const entries = stepsByUnit.get(step.production_order_id) || [];
    entries.push({
      id: step.id,
      stepKind: step.step_kind,
      sequence: step.sequence,
      status: step.status,
      plannedStartAt: step.planned_start_at,
      plannedEndAt: step.planned_end_at,
      durationMinutes: step.duration_minutes,
    });
    stepsByUnit.set(step.production_order_id, entries);
  }
  const orderById = new Map(queueOrders.map((order) => [order.id, order]));
  const shiftUnits = units.map((unit) => {
    const order = orderById.get(unit.order_id);
    // Mesma fonte do gatilho das etapas: versão do pedido ou, sem vínculo, a atual.
    const version = versionById.get(order?.engineering_parameter_version_id) || latestVersion || {};
    return {
      id: unit.id,
      orderId: unit.order_id,
      orderNumber: order?.order_number || null,
      itemId: unit.order_item_id,
      status: unit.status,
      castDate: unit.planned_cast_date,
      finishDate: unit.planned_finish_date,
      curingDays: Number(unit.curing_days),
      productionMinutes: Number(unit.production_minutes_snapshot),
      preparationGroupKey: unit.preparation_group_key,
      preparationWorkdays: Number(unit.preparation_workdays ?? version.preparation_workdays ?? 5),
      finishingWorkdays: Number(version.finishing_workdays ?? 1),
      castStartTime: version.casting_start_time
        ? String(version.casting_start_time).slice(0, 5)
        : shiftStartFromConstant(constantStart ?? 8),
      steps: stepsByUnit.get(unit.id) || [],
    };
  });

  // Calendário: da primeira etapa ainda aberta até bem depois do fim previsto,
  // cobrindo também o período que o simulador usa para a fila.
  // Só o período da atividade muda; nos demais dias vale o que já está gravado,
  // como fazia a reconstrução antiga, que regenerava apenas esse período. O
  // simulador recebe este mesmo calendário.
  const activityDates = [record?.start_date, record?.end_date, current?.start_date, current?.end_date];
  const openStepDates = steps.filter((step) => step.status !== "done" && step.status !== "cancelled" && step.planned_start_at)
    .map((step) => dateInTimeZone(step.planned_start_at, timeZone));
  const windowStart = minDate(today, ...activityDates, ...openStepDates);
  const windowEnd = addDays(maxDate(today, ...activityDates, ...units.map((unit) => unit.planned_finish_date),
    ...queueOrders.map((order) => order.start_date)), HORIZON_DAYS);
  const storedDays = await allRows(() => db.from("calendar_days")
    .select("date, is_working, capacity_minutes, source, exception_id, note")
    .eq("organization_id", organizationId).gte("date", windowStart).lte("date", windowEnd).order("date"),
  "Não foi possível ler o calendário gravado");
  const storedByDate = new Map(storedDays.map((day) => [day.date, day]));
  const inActivity = (date) => [record, current].some((range) => range && date >= range.start_date && date <= range.end_date);
  const changedDates = new Set();
  const calendarDays = buildCalendarDays({ startDate: windowStart, endDate: windowEnd, settings: settings || {}, rules, exceptions })
    .map((day) => {
      const stored = storedByDate.get(day.date);
      if (!inActivity(day.date)) return stored ? { ...stored } : day;
      if (!stored || Boolean(stored.is_working) !== Boolean(day.is_working)
        || Number(stored.capacity_minutes) !== Number(day.capacity_minutes)) changedDates.add(day.date);
      return day;
    });
  const dayByDate = new Map(calendarDays.map((day) => [day.date, day]));

  // Carga gravada. A confirmação apaga a programação planejada de pedidos que
  // não começaram; o que fica conta para o banco e conta aqui.
  const schedules = await allRows(() => db.from("production_schedules")
    .select("order_id, work_date, planned_minutes, status")
    .eq("organization_id", organizationId).gte("work_date", windowStart).in("status", LOAD_STATUSES).order("id"),
  "Não foi possível ler a programação");
  // Pedidos fora da fila: programação em andamento ou concluída já indica produção
  // iniciada; os que só têm linhas planejadas são conferidos no banco.
  const outsideSchedules = schedules.filter((schedule) => !queueIds.has(schedule.order_id));
  const outsideStarted = new Set(outsideSchedules.filter((schedule) => schedule.status !== "planned")
    .map((schedule) => schedule.order_id));
  const plannedOnlyIds = [...new Set(outsideSchedules.map((schedule) => schedule.order_id))]
    .filter((orderId) => !outsideStarted.has(orderId));
  const plannedOnlyOrders = plannedOnlyIds.length ? await inChunks(plannedOnlyIds, (ids) =>
    db.from("orders").select("id, status").eq("organization_id", organizationId).in("id", ids).order("id"),
  "Não foi possível ler os pedidos fora da fila") : [];
  for (const orderId of await startedIdsOf(db, organizationId, plannedOnlyOrders)) outsideStarted.add(orderId);
  const outsideLoads = schedules
    .filter((schedule) => !queueIds.has(schedule.order_id)
      && !(schedule.status === "planned" && !outsideStarted.has(schedule.order_id)))
    .map((schedule) => ({ date: schedule.work_date, minutes: Number(schedule.planned_minutes) }));
  const [capacityEvents, withdrawn] = await Promise.all([
    allRows(() => db.from("production_capacity_events").select("source_unit_id, scheduled_date, production_minutes_snapshot")
      .eq("organization_id", organizationId).gte("scheduled_date", windowStart).order("source_unit_id"),
    "Não foi possível ler a capacidade já consumida"),
    allRows(() => db.from("withdrawn_unit_form_events").select("source_unit_id, scheduled_date, production_minutes_snapshot")
      .eq("organization_id", organizationId).eq("casting_completed", true).gte("scheduled_date", windowStart).order("source_unit_id"),
    "Não foi possível ler concretagens retiradas"),
  ]);
  const eventByUnit = new Map([...withdrawn, ...capacityEvents].map((event) => [event.source_unit_id, event]));
  const liveEventUnits = eventByUnit.size ? new Set((await inChunks([...eventByUnit.keys()], (ids) =>
    db.from("production_orders").select("id").eq("organization_id", organizationId).in("id", ids)
      .in("status", [...RESERVED_STATUSES]).order("id"),
  "Não foi possível conferir concretagens registradas")).map((unit) => unit.id)) : new Set();
  const eventLoads = [...eventByUnit.values()].filter((event) => !liveEventUnits.has(event.source_unit_id))
    .map((event) => ({
      date: event.scheduled_date,
      minutes: Number(event.production_minutes_snapshot) > 0
        ? Number(event.production_minutes_snapshot)
        : Number(dayByDate.get(event.scheduled_date)?.capacity_minutes || 0),
    }));

  /** Adia as peças dos pedidos informados; o restante da carga fica fixo. */
  const shiftOrders = (processed) => {
    const unitMinutes = new Map();
    const scheduled = new Map();
    const add = (map, key, minutes) => map.set(key, (map.get(key) || 0) + minutes);
    for (const unit of units) {
      if (processed.has(unit.order_id) && !INACTIVE_UNIT.has(unit.status)) {
        add(unitMinutes, `${unit.order_id}|${unit.planned_cast_date}`, Number(unit.production_minutes_snapshot) || 0);
      }
    }
    for (const schedule of schedules) {
      if (processed.has(schedule.order_id)) {
        add(scheduled, `${schedule.order_id}|${schedule.work_date}`, Number(schedule.planned_minutes) || 0);
      }
    }
    // Nos pedidos adiados a carga vem das peças; o que a programação gravada tiver
    // além delas (resíduo de peça retirada, por exemplo) também fica fixo.
    const residualLoads = [...scheduled].map(([key, minutes]) => ({
      date: key.split("|")[1],
      minutes: minutes - (unitMinutes.get(key) || 0),
    })).filter((load) => load.minutes > 0);
    const shifts = planCalendarShifts({
      calendarDays,
      units: shiftUnits.filter((unit) => processed.has(unit.orderId)),
      fixedLoads: [...residualLoads, ...outsideLoads, ...eventLoads],
      timeZone,
      changedDates,
    });
    return { shifts, residualLoads };
  };

  let { shifts, residualLoads } = shiftOrders(startedIds);
  let scenario = null;
  let plans = [];
  let planDays = [];
  let keepOrderIds = [];
  let queueWarning = null;
  try {
    scenario = await simulateProductionOrders({
      db,
      organizationId,
      input: { allowEmpty: true },
      now,
      overrides: {
        exceptions,
        calendarDays,
        // Peças planejadas de pedido iniciado fora da fila ficam no banco e ocupam o dia.
        fixedOrderIds: [...outsideStarted],
        // Peças de pedidos iniciados reservam o dia já adiado, mesmo as que estavam atrasadas.
        reservedUnits: units.filter((unit) => startedIds.has(unit.order_id) && RESERVED_STATUSES.has(unit.status))
          .map((unit) => ({
            id: unit.id,
            castDate: shifts.castDateByUnit.get(unit.id) ?? unit.planned_cast_date,
            productionMinutes: Number(unit.production_minutes_snapshot),
          })),
        extraLoads: residualLoads,
      },
    });
    if (scenario.commitContext.sourceRevision !== expectedRevision) throw new CalendarShiftError(CONFLICT_MESSAGE, 409);
    ({ orders: plans, calendarDays: planDays } = persistencePayload(scenario));
  } catch (error) {
    if (!isQueueDataError(error)) throw error;
    if (await readRevision(db, organizationId) !== expectedRevision) throw new CalendarShiftError(CONFLICT_MESSAGE, 409);
    // Sem simulação, a fila não é apagada: as peças de todos os pedidos são adiadas.
    ({ shifts } = shiftOrders(queueIds));
    scenario = null;
    plans = [];
    planDays = [];
    keepOrderIds = [...queueIds];
    queueWarning = `A fila aprovada não foi replanejada: ${error?.message || "erro na simulação"} `
      + "As peças foram adiadas no calendário; replaneje a fila depois de resolver o problema.";
  }

  // Dias gravados: o período da atividade (antigo e novo), os dias que a fila usa
  // e todos os dias entre a preparação e o acabamento das peças adiadas.
  const daysToSave = new Map(planDays.map((day) => [day.date, day]));
  const addRange = (start, end) => {
    if (!start || !end || end < start) return;
    for (const date of dateRange(start, end)) {
      const day = dayByDate.get(date);
      if (day) daysToSave.set(date, day);
    }
  };
  if (record) addRange(record.start_date, record.end_date);
  if (current) addRange(current.start_date, current.end_date);
  for (const change of shifts.changes) {
    const stepDates = change.steps.map((step) => dateInTimeZone(step.plannedStartAt, timeZone));
    addRange(minDate(change.previousCastDate, change.castDate, ...stepDates), maxDate(change.finishDate, change.previousFinishDate));
  }
  const calendarPayload = [...daysToSave.values()].map((day) => ({
    date: day.date,
    is_working: day.is_working,
    capacity_minutes: day.capacity_minutes,
    source: day.source,
    exception_id: day.exception_id,
    note: day.note,
  }));

  const { data, error } = await db.rpc("apply_calendar_activity", {
    p_org_id: organizationId,
    p_expected_revision: expectedRevision,
    p_activity: { mode, id, record: mode === "save" ? record : null, keepOrderIds },
    p_calendar_days: calendarPayload,
    p_unit_shifts: shifts.changes.map(({ previousCastDate: _cast, previousFinishDate: _finish, ...change }) => change),
    p_plans: plans,
  });
  if (error) throw rpcError(error);

  const warnings = [queueWarning];
  if (scenario) {
    try {
      await persistEstimatedDueDates({ db, organizationId, scenario });
    } catch (dueDateError) {
      warnings.push(dueDateError?.message || "A atividade foi gravada, mas os prazos estimados serão atualizados depois.");
    }
    const waitingOrders = (scenario.orders || []).filter((order) => order.totalPlannedQuantity < order.totalRequestedQuantity);
    warnings.push(...waitingOrders.slice(0, 5).map((order) =>
      `${order.orderNumber || "Pedido"}: ${order.totalRequestedQuantity - order.totalPlannedQuantity} unidade(s) aguardam capacidade.`));
  }
  return {
    saved: data?.activity ?? null,
    planning: {
      shiftedUnitCount: shifts.changes.length,
      shiftedOrders: shifts.orders,
      queueReplanned: !queueWarning,
      replannedOrderCount: plans.length,
      scheduledUnitCount: Number(data?.scheduledUnitCount || 0),
      revision: data?.revision ?? null,
      warning: warnings.filter(Boolean).join(" ") || null,
    },
  };
}

import { readCalendar } from "../_shared/calendar-read.js";
import { dateInTimeZone } from "../_shared/production-phases.js";
/*
 * Endpoint de leitura e manutenção do calendário e das suas configurações.
 * Recebe ações da tela de Planejamento e devolve períodos já preparados para
 * renderização no navegador.
 */
import { buildCalendarDays } from "../_shared/calendar.js";
import { planningOrdersWithItems, readAllPages, readByIdChunks, readCalendarProductionUnits, unitCureDates } from "../_shared/calendar-production.js";
import { getServerConfig } from "../_shared/env.js";
import { ensurePost, handleError, json, readJson } from "../_shared/http.js";
import { addDays, normalizeDate } from "../_shared/date-utils.js";
import { summarizePlanningPeriods } from "../_shared/planning-periods.js";
import { formatPieceDetails, formatPieceName } from "../_shared/piece-naming.js";
import { createAdminClient } from "../_shared/supabaseClient.js";

const BATCH_SIZE = 500;
const KINDS = new Set([
  "feriado",
  "dia_extra",
  "parada",
  "manutencao",
  "folga_coletiva",
  "personalizada",
]);

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function badRequest(message: string) {
  return Object.assign(new Error(message), { status: 422 });
}

function booleanValue(value: unknown, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  return ["true", "1", "sim", "yes"].includes(String(value).toLowerCase());
}

function nonNegativeInteger(value: unknown, label: string, fallback = 0) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw badRequest(`${label} deve ser um número inteiro maior ou igual a zero.`);
  return number;
}

function rangeFromPayload(payload: Record<string, unknown>, fallbackStart = todayUTC()) {
  const startDate = normalizeDate(payload.startDate || fallbackStart, "data inicial");
  const endDate = normalizeDate(payload.endDate || startDate, "data final");
  if (endDate < startDate) throw badRequest("A data final não pode ser anterior à data inicial.");
  if (endDate > addDays(startDate, 730)) throw badRequest("O intervalo máximo para o calendário é de 730 dias.");
  return { startDate, endDate };
}

async function regenerate(db: ReturnType<typeof createAdminClient>, organizationId: string, startDate: string, endDate: string) {
  const [{ data: settings, error: settingsError }, { data: rules, error: rulesError }, { data: exceptions, error: exceptionsError }] = await Promise.all([
    db.from("calendar_settings").select("default_capacity_minutes, planning_horizon_days").eq("organization_id", organizationId).maybeSingle(),
    db.from("calendar_working_rules").select("weekday, is_working, capacity_minutes").eq("organization_id", organizationId),
    db.from("calendar_exceptions").select("id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, notes, is_active, updated_at").eq("organization_id", organizationId).eq("is_active", true).lte("start_date", endDate).gte("end_date", startDate),
  ]);
  if (settingsError) throw settingsError;
  if (rulesError) throw rulesError;
  if (exceptionsError) throw exceptionsError;

  const days = buildCalendarDays({ startDate, endDate, settings: settings || {}, rules: rules || [], exceptions: exceptions || [] });
  const records = days.map((day) => ({ organization_id: organizationId, ...day, generated_at: new Date().toISOString() }));
  for (const batch of chunks(records, BATCH_SIZE)) {
    const { error } = await db.from("calendar_days").upsert(batch, { onConflict: "organization_id,date" });
    if (error) throw error;
  }
  return records.length;
}


function validateActivity(payload: Record<string, unknown>) {
  const name = String(payload.name || "").trim();
  if (!name) throw badRequest("Informe o nome da atividade.");
  if (name.length > 160) throw badRequest("O nome da atividade deve ter no máximo 160 caracteres.");
  const kind = String(payload.kind || "personalizada");
  if (!KINDS.has(kind)) throw badRequest("Tipo de atividade inválido.");
  const startDate = normalizeDate(payload.startDate, "data inicial");
  const endDate = normalizeDate(payload.endDate || startDate, "data final");
  if (endDate < startDate) throw badRequest("A data final não pode ser anterior à data inicial.");
  const isWorking = booleanValue(payload.isWorking, false);
  const capacityMinutes = nonNegativeInteger(payload.capacityMinutes, "capacidade", isWorking ? 480 : 0);
  return {
    name,
    kind,
    start_date: startDate,
    end_date: endDate,
    is_working: isWorking,
    capacity_minutes: isWorking ? capacityMinutes : 0,
    priority: nonNegativeInteger(payload.priority, "prioridade", kind === "personalizada" ? 10 : 20),
    notes: String(payload.notes || "").trim().slice(0, 500) || null,
  };
}

async function saveActivity(db: ReturnType<typeof createAdminClient>, organizationId: string, payload: Record<string, unknown>, manualDay = false) {
  const activity = validateActivity({ ...payload, ...(manualDay ? { kind: "personalizada", priority: 100 } : {}) });
  const id = String(payload.id || "").trim();
  let query;
  if (id) {
    query = db.from("calendar_exceptions").update({ ...activity, updated_at: new Date().toISOString(), is_active: true }).eq("id", id).eq("organization_id", organizationId).select("id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, notes, is_active, created_at, updated_at").single();
  } else {
    query = db.from("calendar_exceptions").insert({ organization_id: organizationId, ...activity }).select("id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, notes, is_active, created_at, updated_at").single();
  }
  const { data, error } = await query;
  if (error) throw error;
  const range = rangeFromPayload(payload, activity.start_date);
  await regenerate(db, organizationId, range.startDate, range.endDate);
  return { saved: data, range, ...(await readCalendar(db, organizationId, range.startDate, range.endDate)) };
}

async function deleteActivity(db: ReturnType<typeof createAdminClient>, organizationId: string, payload: Record<string, unknown>) {
  const id = String(payload.id || "").trim();
  if (!id) throw badRequest("Atividade não informada.");
  const { data: current, error: readError } = await db.from("calendar_exceptions").select("id, start_date, end_date").eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (readError) throw readError;
  if (!current) throw Object.assign(new Error("Atividade não encontrada."), { status: 404 });
  const { error } = await db.from("calendar_exceptions").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", id).eq("organization_id", organizationId);
  if (error) throw error;
  const range = rangeFromPayload(payload, current.start_date);
  if (!payload.endDate) range.endDate = current.end_date;
  await regenerate(db, organizationId, range.startDate, range.endDate);
  return { deletedId: id, range, ...(await readCalendar(db, organizationId, range.startDate, range.endDate)) };
}

async function readPlanningData(db: ReturnType<typeof createAdminClient>, organizationId: string, startDate: string, endDate: string) {
  const { data: organization, error: organizationError } = await db.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  if (organizationError) throw organizationError;
  const timeZone = organization?.timezone || "America/Sao_Paulo";
  const [{ data: orders, error: ordersError }, { data: schedules, error: schedulesError }, { data: units, error: unitsError }] = await Promise.all([
    readAllPages(() => db.from("orders")
      .select("id, order_number, work_id, client_id, start_date, planned_start_date, requested_due_date, planned_end_date, forecast_end_date, status")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .order("start_date")
      .order("id")).then(data => ({data, error: null})),
    readAllPages(() => db.from("production_schedules")
      .select("id, order_id, order_item_id, piece_type_id, work_date, planned_quantity, planned_minutes, actual_quantity, status")
      .eq("organization_id", organizationId)
      .neq("status", "cancelled")
      .gte("work_date", startDate)
      .lte("work_date", endDate)
      .order("work_date").order("id")).then(data => ({data, error: null})),
    readCalendarProductionUnits(db, organizationId, startDate, endDate, timeZone),
  ]);
  if (ordersError) throw ordersError;
  if (schedulesError) throw schedulesError;
  if (unitsError) throw unitsError;

  const clientIds = [...new Set((orders || []).map((order) => order.client_id).filter(Boolean))];
  const unitIds = (units || []).map((unit) => unit.id);
  const orderItemIds = [...new Set([
    ...(schedules || []).map((schedule) => schedule.order_item_id),
    ...(units || []).map((unit) => unit.order_item_id),
  ].filter(Boolean))];
  const orderIds = (orders || []).map((order) => order.id);
  const itemFields = "id, order_id, piece_type_id, quantity, production_minutes_snapshot, sequence, observations";
  // Listas longas de ids vão em lotes para não estourar a URL do PostgREST.
  const [clientsResult, worksResult, orderItems, legacyStarted, unitStarted] = await Promise.all([
    clientIds.length
      ? readByIdChunks(clientIds, (ids: string[]) => db.from("clients").select("id, name").eq("organization_id", organizationId).in("id", ids).order("id")).then(data => ({data, error: null}))
      : Promise.resolve({ data: [], error: null }),
    readAllPages(() => db.from("works").select("id, work_number, name, client_id, start_date, requested_due_date, status, is_active").eq("organization_id", organizationId).eq("is_active", true).order("name").order("id")).then(data => ({data, error: null})),
    readByIdChunks(orderIds, (ids: string[]) => db.from("order_items").select(itemFields)
      .eq("organization_id", organizationId).in("order_id", ids).order("id")),
    readByIdChunks(orderIds, (ids: string[]) => db.from("production_schedules").select("id, order_id")
      .eq("organization_id", organizationId).in("order_id", ids).in("status", ["in_progress", "done"]).order("id")),
    readByIdChunks(orderIds, (ids: string[]) => db.from("production_orders").select("id, order_id")
      .eq("organization_id", organizationId).in("order_id", ids).in("status", ["in_progress", "done", "pronta", "scrapped"]).order("id")),
  ]);
  if (clientsResult.error) throw clientsResult.error;
  if (worksResult.error) throw worksResult.error;
  // Unidades e programações do período podem apontar para itens de pedidos fora da lista ativa.
  const loadedItemIds = new Set(orderItems.map((item) => item.id));
  const [extraItems, extraWorks] = await Promise.all([
    readByIdChunks(orderItemIds.filter((id) => !loadedItemIds.has(id)), (ids: string[]) => db.from("order_items").select(itemFields)
      .eq("organization_id", organizationId).in("id", ids).order("id")),
    // Pedidos ativos de obras inativas mantêm o nome da obra no calendário e no backlog.
    readByIdChunks((orders || []).map((order) => order.work_id).filter((id) => id && !(worksResult.data || []).some((work) => work.id === id)),
      (ids: string[]) => db.from("works").select("id, name").eq("organization_id", organizationId).in("id", ids).order("id")),
  ]);
  const allItems = [...orderItems, ...extraItems];

  const pieceTypeIds = [...new Set(allItems.map((item) => item.piece_type_id).filter(Boolean))];
  const [pieceTypesResult] = await Promise.all([
    pieceTypeIds.length
      ? readByIdChunks(pieceTypeIds, (ids: string[]) => db.from("piece_types").select("id, code, name, piece_kind, dimension_x_cm, dimension_y_cm, dimension_z_cm, dimensions, custom_fields").eq("organization_id", organizationId).in("id", ids).order("id")).then(data => ({data, error: null}))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pieceTypesResult.error) throw pieceTypesResult.error;

  const clientById = new Map((clientsResult.data || []).map((client) => [client.id, client.name]));
  const workById = new Map([...(worksResult.data || []), ...extraWorks].map((work) => [work.id, work.name]));
  const pieceById = new Map((pieceTypesResult.data || []).map((piece) => [piece.id, piece]));
  const itemById = new Map(allItems.map((item) => [item.id, item]));
  // Em lotes e paginado: um mês cheio passa de 1000 etapas e o PostgREST cortaria o resto.
  const steps = await readByIdChunks(unitIds, (ids: string[]) => db.from("production_order_steps")
    .select("id, production_order_id, step_kind, planned_start_at, planned_end_at")
    .eq("organization_id", organizationId).in("production_order_id", ids)
    .in("step_kind", ["preparacao", "concretagem"]).neq("status", "cancelled").order("id"));
  const stepByUnitAndKind = new Map<string, any>();
  for (const step of steps) {
    const key = `${step.production_order_id}|${step.step_kind}`;
    if (!stepByUnitAndKind.has(key)) stepByUnitAndKind.set(key, step);
  }
  const localDay = (value: string | null) => value ? dateInTimeZone(value, timeZone) : null;
  const productionOrders = (units || []).map((unit) => {
    const item = itemById.get(unit.order_item_id);
    const piece = pieceById.get(item?.piece_type_id);
    const preparation = stepByUnitAndKind.get(`${unit.id}|preparacao`);
    const casting = stepByUnitAndKind.get(`${unit.id}|concretagem`);
    return {
      ...unit,
      ...unitCureDates(unit),
      preparation_start_date: localDay(preparation?.planned_start_at || null),
      preparation_end_date: localDay(preparation?.planned_end_at || null),
      casting_start_at: casting?.planned_start_at || null,
      casting_end_at: casting?.planned_end_at || null,
      piece_type_id: item?.piece_type_id || null,
      sequence: item?.sequence || null,
      piece_code: piece?.code || "",
      piece_name: piece ? formatPieceName(piece) : "Peça",
      piece_dimensions: piece ? formatPieceDetails(piece) : "",
      position_code: null,
      allocation_status: null,
      scheduled_date: unit.planned_cast_date,
    };
  });
  return {
    works: worksResult.data || [],
    orders: planningOrdersWithItems(orders || [], orderItems, pieceById, workById, clientById),
    schedules: (schedules || []).map((schedule) => ({
      ...schedule,
      piece_code: pieceById.get(schedule.piece_type_id)?.code || "",
      piece_name: pieceById.has(schedule.piece_type_id) ? formatPieceName(pieceById.get(schedule.piece_type_id)) : "Peça",
      piece_dimensions: pieceById.has(schedule.piece_type_id) ? formatPieceDetails(pieceById.get(schedule.piece_type_id)) : "",
    })),
    productionOrders,
    timeZone,
    capacityByPositions: [],
    positions: [],
    startedOrderIds: [...new Set([
      ...legacyStarted.map((schedule) => schedule.order_id),
      ...unitStarted.map((unit) => unit.order_id),
    ])],
  };
}

// A consulta mensal acima traz somente unidades do intervalo visível. O PDF
// precisa do início e do fim de todas as unidades dos pedidos já iniciados.
async function readPlanningPeriods(db: ReturnType<typeof createAdminClient>, organizationId: string, payload: Record<string, unknown>) {
  const rawIds = Array.isArray(payload.orderIds) ? payload.orderIds : [];
  const orderIds = [...new Set(rawIds.map((value) => String(value).trim()))];
  if (orderIds.length > 1000 || orderIds.some((id) => !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))) {
    throw badRequest("Lista de pedidos inválida para o calendário em PDF.");
  }
  if (!orderIds.length) return { periods: [] };

  const readPages = async (query: () => any) => {
    const rows: any[] = [];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const { data, error } = await query().range(offset, offset + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < 1000) return rows;
    }
    throw badRequest("Há unidades demais para gerar o calendário. Revise a programação.");
  };

  const items: any[] = [];
  const units: any[] = [];
  for (const batch of chunks(orderIds, 50)) {
    const [batchItems, batchUnits] = await Promise.all([
      readPages(() => db.from("order_items")
        .select("id, order_id, quantity")
        .eq("organization_id", organizationId)
        .in("order_id", batch)
        .order("id")),
      readPages(() => db.from("production_orders")
        .select("id, order_id, planned_cast_date, forecast_end_date, status")
        .eq("organization_id", organizationId)
        .in("order_id", batch)
        .in("status", ["planned", "in_progress", "done", "pronta"])
        .order("planned_cast_date")
        .order("id")),
    ]);
    items.push(...batchItems);
    units.push(...batchUnits);
  }
  return { periods: summarizePlanningPeriods(orderIds, items, units) };
}

async function readCalendarSettings(db: ReturnType<typeof createAdminClient>, organizationId: string) {
  // O horário de início da concretagem vem da versão de Engenharia, não do calendário.
  const [{ data: settings, error: settingsError }, { data: rules, error: rulesError }] = await Promise.all([
    db.from("calendar_settings").select("default_capacity_minutes, planning_horizon_days").eq("organization_id", organizationId).maybeSingle(),
    db.from("calendar_working_rules").select("weekday, is_working, capacity_minutes").eq("organization_id", organizationId).order("weekday"),
  ]);
  if (settingsError) throw settingsError;
  if (rulesError) throw rulesError;
  return {
    settings: settings || { default_capacity_minutes: 480, planning_horizon_days: 365 },
    rules: rules || [],
  };
}

async function saveCalendarSettings(db: ReturnType<typeof createAdminClient>, organizationId: string, payload: Record<string, unknown>) {
  const defaultCapacityMinutes = nonNegativeInteger(payload.defaultCapacityMinutes, "capacidade padrão", 480);
  if (defaultCapacityMinutes > 1440) throw badRequest("A capacidade padrão não pode ultrapassar 1440 minutos por dia.");
  if (!Array.isArray(payload.rules) || payload.rules.length !== 7) throw badRequest("Informe a regra de trabalho para cada dia da semana.");
  const seenWeekdays = new Set<number>();
  const rules = payload.rules.map((value) => {
    if (!value || typeof value !== "object") throw badRequest("Regra semanal inválida.");
    const rule = value as Record<string, unknown>;
    const weekday = Number(rule.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || seenWeekdays.has(weekday)) throw badRequest("Cada dia da semana deve aparecer uma única vez.");
    seenWeekdays.add(weekday);
    const isWorking = booleanValue(rule.isWorking, false);
    const capacityMinutes = nonNegativeInteger(rule.capacityMinutes, "capacidade do dia", defaultCapacityMinutes);
    if (capacityMinutes > 1440) throw badRequest("A capacidade diária não pode ultrapassar 1440 minutos.");
    return {
      organization_id: organizationId,
      weekday,
      is_working: isWorking,
      capacity_minutes: isWorking ? capacityMinutes : 0,
    };
  });
  const [{ error: settingsError }, { error: rulesError }] = await Promise.all([
    db.from("calendar_settings").upsert({ organization_id: organizationId, default_capacity_minutes: defaultCapacityMinutes }, { onConflict: "organization_id" }),
    db.from("calendar_working_rules").upsert(rules, { onConflict: "organization_id,weekday" }),
  ]);
  if (settingsError) throw settingsError;
  if (rulesError) throw rulesError;
  return readCalendarSettings(db, organizationId);
}

async function handler(request: Request) {
  try {
    const method = ensurePost(request);
    if (method === "options") return json({ ok: true });
    const config = getServerConfig();
    const payload = await readJson(request);
    const db = createAdminClient(config);
    const action = String(payload.action || "get");
    if (action === "get") {
      const range = rangeFromPayload(payload);
      return json({ ok: true, range, ...(await readCalendar(db, config.organizationId, range.startDate, range.endDate)) });
    }
    if (action === "planning_data") {
      const range = rangeFromPayload(payload);
      return json({ ok: true, range, ...(await readPlanningData(db, config.organizationId, range.startDate, range.endDate)) });
    }
    if (action === "planning_periods") {
      return json({ ok: true, ...(await readPlanningPeriods(db, config.organizationId, payload)) });
    }
    if (action === "get_settings") {
      return json({ ok: true, ...(await readCalendarSettings(db, config.organizationId)) });
    }
    if (action === "save_settings") {
      return json({ ok: true, ...(await saveCalendarSettings(db, config.organizationId, payload)) });
    }
    if (action === "save_activity" || action === "save_day") {
      return json({ ok: true, ...(await saveActivity(db, config.organizationId, payload, action === "save_day")) });
    }
    if (action === "delete_activity") {
      return json({ ok: true, ...(await deleteActivity(db, config.organizationId, payload)) });
    }
    throw badRequest("Ação de calendário inválida.");
  } catch (error) {
    return handleError(error);
  }
}

Deno.serve(handler);

import { addDays } from "./date-utils.js";
import { formatPieceDetails, formatPieceName } from "./piece-naming.js";
import { zonedDateTimeToUtc } from "./production-phases.js";

/**
 * Lê linhas filtradas por muitos ids em lotes (URL curta) e páginas de 1000
 * (limite de linhas do PostgREST). `buildQuery(ids)` deve ordenar por coluna única.
 */
export async function readByIdChunks(ids, buildQuery, chunkSize = 100) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  const rows = [];
  for (let index = 0; index < unique.length; index += chunkSize) {
    const slice = unique.slice(index, index + chunkSize);
    rows.push(...await readAllPages(() => buildQuery(slice)));
  }
  return rows;
}

/** Lê todas as páginas de 1000 linhas; `buildQuery()` deve ordenar por coluna única. */
export async function readAllPages(buildQuery) {
  const rows = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const { data, error } = await buildQuery().range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  return rows;
}

/** Pedidos do Planejamento no mesmo formato do bootstrap de Operações: itens com nome da peça. */
export function planningOrdersWithItems(orders, items, pieceById, workNameById, clientNameById) {
  const itemsByOrder = new Map();
  for (const item of items || []) {
    const piece = pieceById.get(item.piece_type_id);
    const list = itemsByOrder.get(item.order_id) || [];
    list.push({
      ...item,
      piece_code: piece?.code || "",
      piece_name: piece ? formatPieceName(piece) : "Peça",
      piece_dimensions: piece ? formatPieceDetails(piece) : "",
    });
    itemsByOrder.set(item.order_id, list);
  }
  return (orders || []).map((order) => ({
    ...order,
    work_name: workNameById.get(order.work_id) || "",
    client_name: clientNameById.get(order.client_id) || "",
    items: (itemsByOrder.get(order.id) || []).sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0)),
  }));
}

/** Datas civis de cura; uma unidade sem concretagem planejada mantém as datas gravadas. */
export function unitCureDates(unit) {
  const curingDays = Number(unit.curing_days);
  if (!unit.planned_cast_date || unit.curing_days == null || !Number.isFinite(curingDays)) {
    return { planned_cure_start_date: unit.planned_cure_start_date || null, planned_cure_end_date: unit.planned_cure_end_date || null };
  }
  return {
    planned_cure_start_date: addDays(unit.planned_cast_date, 1),
    planned_cure_end_date: addDays(unit.planned_cast_date, curingDays),
  };
}

const unitFields = "id, order_id, order_item_id, unit_sequence, planned_cast_date, planned_cure_start_date, planned_cure_end_date, planned_finish_date, planned_end_date, forecast_end_date, curing_days, production_minutes_snapshot, status";
const unitStatuses = ["planned", "in_progress", "done", "pronta"];

/** Inclui preparações no período mesmo quando a concretagem cair no mês seguinte. */
export async function readCalendarProductionUnits(db, organizationId, startDate, endDate, timeZone = "America/Sao_Paulo") {
  // Paginado: o PostgREST devolve no máximo 1000 linhas por chamada, mesmo com limit maior.
  const [units, preparations] = await Promise.all([
    readAllPages(() => db.from("production_orders").select(unitFields)
      .eq("organization_id", organizationId).in("status", unitStatuses)
      .lte("planned_cast_date", endDate).gte("planned_end_date", startDate)
      .order("planned_cast_date").order("id")),
    readAllPages(() => db.from("production_order_steps").select("production_order_id")
      .eq("organization_id", organizationId).eq("step_kind", "preparacao")
      .neq("status", "cancelled")
      .lt("planned_start_at", zonedDateTimeToUtc(addDays(endDate, 1), "00:00", timeZone))
      .gte("planned_end_at", zonedDateTimeToUtc(startDate, "00:00", timeZone)).order("id")),
  ]);
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const missingIds = [...new Set(preparations.map((step) => step.production_order_id))]
    .filter((id) => id && !byId.has(id));
  const extra = await readByIdChunks(missingIds, (ids) => db.from("production_orders").select(unitFields)
    .eq("organization_id", organizationId).in("status", unitStatuses).in("id", ids).order("id"), 50);
  for (const unit of extra) byId.set(unit.id, unit);
  return { data: [...byId.values()], error: null };
}

/**
 * Adapta a resposta do simulador para as três visões do calendário.
 * A resposta é uma previsão: nenhum destes registros é uma reserva gravada.
 */
export function calendarUnitsFromScenario(scenario, orders = []) {
  const itemLabels = new Map(orders.flatMap((order) =>
    (order.items || []).map((item) => [item.id, {
      code: item.piece_code || "",
      name: item.piece_name || "Peça",
      dimensions: item.piece_dimensions || "",
    }])
  ));
  return (scenario?.orders || []).flatMap((order) => (order.units || []).map((unit) => {
    // Os passos do simulador carregam o horário exato previsto na fábrica.
    const casting = (unit.steps || []).find((step) => step.stepKind === "concretagem");
    const rawMinutes = Number(unit.productionMinutesSnapshot ?? casting?.durationMinutes);
    return {
      order_id: order.orderId,
      order_item_id: unit.itemId,
      piece_type_id: unit.pieceTypeId,
      piece_code: itemLabels.get(unit.itemId)?.code || "",
      piece_name: itemLabels.get(unit.itemId)?.name || "Peça",
      piece_dimensions: itemLabels.get(unit.itemId)?.dimensions || "",
      planned_cast_date: unit.castDate,
      planned_cure_start_date: unit.cureStartDate,
      planned_cure_end_date: unit.cureEndDate,
      planned_finish_date: unit.finishDate,
      preparation_start_date: unit.preparationStartDate,
      preparation_end_date: unit.preparationEndDate,
      preparation_required: unit.preparationRequired,
      preparation_reason: unit.preparationReason,
      production_minutes_snapshot: Number.isSafeInteger(rawMinutes) && rawMinutes > 0 ? rawMinutes : null,
      casting_start_at: casting?.plannedStartAt ?? null,
      casting_end_at: casting?.plannedEndAt ?? null,
      unit_sequence: unit.unitSequence,
      forecast_kind: order.status === "orcamento" ? "quote" : "approved",
      status: "forecast",
    };
  }));
}

/** Agrupa peças por item e etapa; preparação usa dias úteis e cura, dias corridos. */
export function calendarProductionEvents(units, date, isWorking) {
  const groups = new Map();
  const add = (kind, unit) => {
    const key = [kind, unit.order_id, unit.order_item_id, unit.piece_name, unit.piece_dimensions, unit.forecast_kind || "confirmed"].join("|");
    const group = groups.get(key) || { kind, value: kind === "casting" ? {...unit, production_minutes_snapshot:0, casting_start_at:null, casting_end_at:null} : unit, quantity: 0 };
    if (kind === "casting") {
      group.value.production_minutes_snapshot += Number(unit.production_minutes_snapshot) || 0;
      if (unit.casting_start_at && (!group.value.casting_start_at || unit.casting_start_at < group.value.casting_start_at)) group.value.casting_start_at = unit.casting_start_at;
      if (unit.casting_end_at && (!group.value.casting_end_at || unit.casting_end_at > group.value.casting_end_at)) group.value.casting_end_at = unit.casting_end_at;
    }
    group.quantity += 1;
    groups.set(key, group);
  };
  for (const unit of units) {
    if (isWorking && unit.preparation_start_date && date >= unit.preparation_start_date && date <= unit.preparation_end_date) add("preparation", unit);
    if (unit.planned_cast_date === date) add("casting", unit);
    if (unit.planned_cure_start_date && date >= unit.planned_cure_start_date && date <= unit.planned_cure_end_date) add("curing", unit);
    if (unit.planned_finish_date === date) add("finish", unit);
  }
  return [...groups.values()];
}

export function visibleCalendarUnits(scenarioUnits, persistedUnits, startedOrderIds, confirmedOrderIds = null) {
  const started = new Set(startedOrderIds);
  const confirmed = confirmedOrderIds === null ? null : new Set(confirmedOrderIds);
  return [...persistedUnits.filter((unit) => started.has(unit.order_id) ||
    (scenarioUnits == null && unit.status === "planned" && (!confirmed || confirmed.has(unit.order_id)))), ...(scenarioUnits || [])];
}

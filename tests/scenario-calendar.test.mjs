import test from "node:test";
import assert from "node:assert/strict";
import { calendarUnitsFromScenario, calendarProductionEvents, visibleCalendarUnits } from "../dist/js/features/planning/scenario-calendar.js";

test("calendário associa a previsão ao item e identifica orçamento", () => {
  const units = calendarUnitsFromScenario({orders:[{orderId:"A",status:"orcamento",units:[{itemId:"i1",castDate:"2026-01-12"}]}]},[
    {id:"A",items:[{id:"i1",piece_code:"0000001",piece_name:"Pilar 40×40",piece_dimensions:"40 × 100 × 40 cm"}]}
  ]);
  assert.equal(units[0].piece_name,"Pilar 40×40");
  assert.equal(units[0].piece_code,"0000001");
  assert.equal(units[0].order_id,"A");
  assert.equal(units[0].forecast_kind,"quote");
});

test("dia agrupa quantidade do item e separa pedidos e comprimentos diferentes", () => {
  const unit={order_id:"A",order_item_id:"i1",piece_name:"Pilar 40×40",piece_dimensions:"40 × 100 × 40 cm",planned_cast_date:"2026-01-12"};
  const events=calendarProductionEvents([unit,unit,{...unit,order_item_id:"i2",piece_dimensions:"40 × 200 × 40 cm"},{...unit,order_id:"B"}],"2026-01-12",true);
  assert.deepEqual(events.map(event=>event.quantity),[2,1,1]);
  assert.equal(events[1].value.piece_dimensions,"40 × 200 × 40 cm");
});

test("preparação só aparece em dia útil e cura continua no fim de semana", () => {
  const unit={order_id:"A",order_item_id:"i1",preparation_start_date:"2026-01-08",preparation_end_date:"2026-01-14",planned_cure_start_date:"2026-01-09",planned_cure_end_date:"2026-01-11"};
  assert.deepEqual(calendarProductionEvents([unit],"2026-01-10",false).map(event=>event.kind),["curing"]);
  assert.deepEqual(calendarProductionEvents([unit],"2026-01-09",true).map(event=>event.kind),["preparation","curing"]);
});

test("previsão substitui plano antigo pendente e conserva apenas pedidos iniciados", () => {
  const forecast=[{order_id:"novo",planned_cast_date:"2026-01-12"}];
  const persisted=[{order_id:"novo",planned_cast_date:"2026-01-05"},{order_id:"iniciado",planned_cast_date:"2026-01-06"}];
  assert.deepEqual(visibleCalendarUnits(forecast,persisted,["iniciado"]),[persisted[1],forecast[0]]);
  assert.deepEqual(visibleCalendarUnits(null,persisted,["iniciado"]),[persisted[1]]);
});

test("sem cenário, reservas planned aparecem sem incluir canceladas ou pedidos fora da fila", () => {
  const confirmed = { order_id: "ativo", status: "planned" };
  const started = { order_id: "iniciado", status: "in_progress" };
  const persisted = [confirmed, started, { order_id: "cancelado", status: "planned" }, { order_id: "ativo", status: "cancelled" }];
  assert.deepEqual(visibleCalendarUnits(null, persisted, ["iniciado"], ["ativo"]), [confirmed, started]);
  assert.deepEqual(visibleCalendarUnits([], persisted, ["iniciado"], ["ativo"]), [started]);
});

test("eventos mantêm reservas e hipóteses em grupos visualmente distintos", () => {
  const confirmed = { order_id: "A", order_item_id: "i1", planned_cast_date: "2026-01-12", status: "planned" };
  const events = calendarProductionEvents([confirmed, { ...confirmed, forecast_kind: "quote", status: "forecast" }], "2026-01-12", true);
  assert.equal(events.length, 2);
  assert.equal(events[0].value.forecast_kind, undefined);
  assert.equal(events[1].value.forecast_kind, "quote");
});

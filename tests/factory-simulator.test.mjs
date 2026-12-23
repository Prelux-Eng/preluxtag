import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";
import { simulateProject } from "../supabase/functions/_shared/project-domain.js";
import { simulateProductionOrders } from "../supabase/functions/_shared/factory-simulation-service.js";

function calendar(capacity=480, endDate="2026-08-31", exceptions=[]) {
 return buildCalendarDays({startDate:"2026-01-05", endDate, settings:{default_capacity_minutes:capacity}, exceptions});
}
function piece(quantity=5, extra={}) {
 return {id:"item",pieceTypeId:"pilar",pieceKind:"pilar",quantity,sequence:1,
 dimensionXcm:40,dimensionYcm:100,dimensionZcm:40,productionMinutesSnapshot:120,...extra};
}
function order(id="A", items=[piece()],extra={}) {
 return {id,orderNumber:id,status:"aprovado",startDate:"2026-01-05",approvedAt:"2026-01-01",items,...extra};
}
function simulate(orders=[order()],extra={}) {return simulateProject({calendarDays:calendar(),orders,...extra});}

test("cinco pilares 40×40 compartilham uma preparação de cinco dias úteis",()=>{
 const result=simulate(); const plan=result.orders[0];
 assert.equal(plan.units.length,5);
 assert.deepEqual(plan.units.map(u=>u.castDate),["2026-01-12","2026-01-12","2026-01-12","2026-01-12","2026-01-13"]);
 assert.equal(plan.units.filter(u=>u.preparationRequired).length,1);
 assert.deepEqual(plan.units[0].preparationDates,["2026-01-05","2026-01-06","2026-01-07","2026-01-08","2026-01-09"]);
 assert.equal(plan.plannedEndDate,"2026-01-16");
 assert.equal(plan.totalProductionMinutes,600);
 assert.equal(plan.totalVolumeM3,0.8);
 assert.equal(plan.totalWeightKg,2000);
 assert.ok(plan.units.every(u=>u.positionCode===null && u.moldCatalogCodes.length===0));
});
test("capacidade por minutos permite mais de quatro peças por dia",()=>{
 const plan=simulate([order("A",[piece(10,{productionMinutesSnapshot:30})])]).orders[0];
 assert.equal(new Set(plan.units.map(u=>u.castDate)).size,1);
});
test("mesmo tipo e seção compartilham preparação entre itens de comprimentos diferentes",()=>{
 const plan=simulate([order("A",[piece(2),piece(2,{id:"item2",dimensionYcm:200,sequence:2})])]).orders[0];
 assert.equal(plan.units.filter(u=>u.preparationRequired).length,1);
});
test("outro tipo ou seção recebe preparação própria e outro pedido não herda preparação",()=>{
 const result=simulate([order("A",[piece(1),piece(1,{id:"i2",dimensionXcm:30}),piece(1,{id:"i3",pieceKind:"viga"})]),order("B",[piece(1)])]);
 assert.equal(result.orders[0].units.filter(u=>u.preparationRequired).length,3);
 assert.equal(result.orders[1].units[0].preparationRequired,true);
});
test("formas e posições ausentes ou em manutenção não alteram o resultado",()=>{
 assert.deepEqual(simulate(),simulate([order()],{positions:[{code:"P01",status:"em_manutencao"}]}));
});
test("minutos mistos e reservas existentes consomem a capacidade global",()=>{
 const result=simulate([order("A",[piece(2,{productionMinutesSnapshot:180})])],{
  calendarDays:calendar(300),existingReservations:[{scheduledDate:"2026-01-12",status:"done",productionMinutesSnapshot:150}]
 });
 assert.deepEqual(result.orders[0].units.map(u=>u.castDate),["2026-01-13","2026-01-14"]);
});
test("reserva legada sem minutos bloqueia o turno inteiro",()=>{
 const plan=simulate([order("A",[piece(1)])],{existingReservations:[{scheduledDate:"2026-01-12",status:"done"}]}).orders[0];
 assert.equal(plan.units[0].castDate,"2026-01-13");
});
test("unidade maior que o turno informa conflito e não inventa data",()=>{
 const plan=simulate([order("A",[piece(1,{productionMinutesSnapshot:481})])]).orders[0];
 assert.equal(plan.units.length,0);assert.equal(plan.conflicts[0].type,"capacity");assert.equal(plan.plannedEndDate,null);
});
test("cura usa dias corridos e acabamento passa ao próximo dia útil",()=>{
 const plan=simulate([order("A",[piece(1)])],{calendarDays:calendar(480,"2026-08-31",[
 {id:"feriado",name:"Feriado",kind:"feriado",start_date:"2026-01-15",end_date:"2026-01-15",is_working:false,capacity_minutes:0,priority:10,is_active:true}
 ])}).orders[0];
 assert.equal(plan.units[0].cureEndDate,"2026-01-14");assert.equal(plan.units[0].finishDate,"2026-01-16");
});
test("aprovados precedem orçamentos e aprovação mais antiga tem prioridade",()=>{
 const result=simulate([order("quote",[piece(1)],{status:"orcamento"}),order("B",[piece(1)],{approvedAt:"2026-01-02"}),order("A",[piece(4)])]);
 assert.deepEqual(result.orders.map(o=>o.orderId),["A","B","quote"]);
 assert.equal(result.orders[1].units[0].castDate,"2026-01-13");
 assert.equal(result.orders[2].reservesCapacityOnConfirmation,false);
});
test("limite de 90 dias e ajuste externo continuam sem alterar a sequência-base",()=>{
 const base=simulate([order("A",[piece(100,{productionMinutesSnapshot:480})])]).orders[0];
 const adjusted=simulate([order("A",[piece(100,{productionMinutesSnapshot:480})],{delayAdjustments:[{reason:"Atraso",occurredOn:"2026-01-05",impactDays:3}]})]).orders[0];
 assert.ok(base.overLimitDays>0);assert.equal(base.maximumDueDate,"2026-04-05");
 assert.equal(base.plannedEndDate,adjusted.plannedEndDate);assert.ok(adjusted.forecastEndDate>base.forecastEndDate);
});
test("versão técnica controla duração da preparação e densidade",()=>{
 const plan=simulate([order("A",[piece(1)],{engineeringParameters:{preparationWorkdays:3,castingWorkdays:1,curingCalendarDays:2,finishingWorkdays:1,maxCastingsPerWorkday:4,maximumOrderCalendarDays:90,castingStartTime:"08:00",concreteDensityKgM3:3000}})]).orders[0];
 assert.equal(plan.units[0].castDate,"2026-01-08");assert.equal(plan.totalWeightKg,480);
});

test("preparação fica nos dias úteis imediatamente anteriores à concretagem, após a fila", () => {
  const result = simulate([order("A", [piece(8, { productionMinutesSnapshot: 480 })]), order("B", [piece(1)], { approvedAt: "2026-01-02" })]);
  const next = result.orders[1].units[0];
  assert.equal(next.castDate, "2026-01-22");
  assert.deepEqual(next.preparationDates, ["2026-01-15", "2026-01-16", "2026-01-19", "2026-01-20", "2026-01-21"]);
});

test("agrupamento A/B/A mantém a primeira ocorrência e não intercala outro pedido", () => {
  const result = simulate([
    order("A", [piece(1, { id: "a1", sequence: 1, productionMinutesSnapshot: 480 }), piece(1, { id: "b", sequence: 2, dimensionXcm: 30, productionMinutesSnapshot: 480 }), piece(1, { id: "a2", sequence: 3, dimensionYcm: 200, productionMinutesSnapshot: 480 })]),
    order("B", [piece(1)], { approvedAt: "2026-01-02" }),
  ]);
  assert.deepEqual(result.orders[0].units.map((unit) => unit.itemId), ["a1", "a2", "b"]);
  assert.deepEqual(result.orders[0].units.map((unit) => unit.castDate), ["2026-01-12", "2026-01-13", "2026-01-14"]);
  assert.equal(result.orders[0].units.filter((unit) => unit.preparationRequired).length, 2);
  assert.ok(result.orders[1].units[0].castDate >= "2026-01-14");
});

test("FIFO reserva primeiro o prioritário e encaixa o próximo nos minutos restantes", () => {
  const result = simulate([order("A", [piece(1, { productionMinutesSnapshot: 480 })]), order("B", [piece(1)], { approvedAt: "2026-01-02" })], {
    existingReservations: [{ scheduledDate: "2026-01-12", status: "done", productionMinutesSnapshot: 120 }],
  });
  assert.equal(result.orders[0].units[0].castDate, "2026-01-13");
  assert.equal(result.orders[1].units[0].castDate, "2026-01-12");
});
test("pedido prioritário com início futuro não bloqueia datas anteriores", () => {
 const result=simulate([order("A",[piece(1)],{startDate:"2026-02-02"}),order("B",[piece(1)],{approvedAt:"2026-01-02"})]);
 assert.deepEqual(result.orders.map(o=>o.orderId),["A","B"]);
 assert.equal(result.orders[0].units[0].castDate,"2026-02-09");
 assert.equal(result.orders[1].units[0].castDate,"2026-01-12");
});
test("programação respeita o dia atual e mantém início contratual",()=>{
 const plan=simulate([order("A",[piece(1)])],{earliestSchedulingDate:"2026-01-12"}).orders[0];
 assert.equal(plan.startDate,"2026-01-05");assert.equal(plan.units[0].preparationStartDate,"2026-01-12");assert.equal(plan.units[0].castDate,"2026-01-19");
});

test("API de simulação não grava e respeita concretagem de unidade retirada", async () => {
  const tables = {
    orders: [
      { id: "approved", order_number: "PED-0001", status: "aprovado", start_date: "2026-01-05", requested_due_date: "2026-04-05", approved_at: "2026-01-02T08:00:00Z", created_at: "2026-01-01T08:00:00Z", organization_id: "org", is_active: true, engineering_parameter_version_id: "engineering-v1" },
      { id: "quoted", order_number: "PED-0002", status: "orcamento", start_date: "2026-01-05", requested_due_date: "2026-04-05", created_at: "2026-01-01T07:00:00Z", organization_id: "org", is_active: true },
      { id: "unselected", order_number: "PED-0003", status: "orcamento", start_date: "2026-01-05", requested_due_date: "2026-04-05", created_at: "2026-01-01T06:00:00Z", organization_id: "org", is_active: true },
    ],
    mold_positions: ["P01", "P02", "P03", "P04"].map((code, index) => ({
      id: code, code, organization_id: "org", status: index ? "em_manutencao" : "disponivel",
      configuration_kind: "pilar_viga", leito_catalog_code: "LEITO_20", lateral_catalog_code: "LATERAL_25",
    })),
    calendar_settings: [{ organization_id: "org", default_capacity_minutes: 480, planning_horizon_days: 365 }],
    calendar_working_rules: [],
    organizations: [{ id: "org", timezone: "America/Sao_Paulo" }],
    production_orders: [],
    allocations: [],
    withdrawn_unit_form_events: [],
    order_items: ["approved", "quoted", "unselected"].map((id) => ({
      id: "item-" + id, order_id: id, piece_type_id: "piece-viga",
      quantity: 1, sequence: 1, organization_id: "org",
    })),
    piece_types: [{
      id: "piece-viga", organization_id: "org", piece_kind: "viga",
      dimension_x_cm: 20, dimension_y_cm: 100, dimension_z_cm: 25,
      production_minutes_per_unit: 30,
    }],
    piece_type_molds: [
      { piece_type_id: "piece-viga", role: "leito", catalog_code: "LEITO_20", organization_id: "org" },
      { piece_type_id: "piece-viga", role: "lateral", catalog_code: "LATERAL_25", organization_id: "org" },
    ],
    calendar_exceptions: [],
    delay_adjustments: [{
      organization_id: "org",
      order_id: "approved",
      reason: "Manutenção elétrica",
      occurred_on: "2026-01-02",
      impact_days: 2,
    }],
    factory_plan_revisions: [{ organization_id: "org", revision: 1 }],
    engineering_parameter_versions: [
      { id: "engineering-v2", version_number: 2, preparation_workdays: 5, casting_workdays: 1, curing_calendar_days: 2, finishing_workdays: 1, max_castings_per_workday: 4, maximum_order_calendar_days: 90, casting_start_time: "08:00:00", concrete_density_kg_m3: 2500, organization_id: "org" },
      { id: "engineering-v1", version_number: 1, preparation_workdays: 5, casting_workdays: 1, curing_calendar_days: 2, finishing_workdays: 1, max_castings_per_workday: 4, maximum_order_calendar_days: 90, casting_start_time: "07:30:00", concrete_density_kg_m3: 3000, organization_id: "org" },
    ],
  };
  let writes = 0;
  class Query {
    constructor(name) { this.name = name; this.filters = []; this.maxRows = Infinity; }
    select() { return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
    lte(key, value) { this.filters.push((row) => row[key] <= value); return this; }
    gte(key, value) { this.filters.push((row) => row[key] >= value); return this; }
    order() { return this; }
    limit(count) { this.maxRows = count; return this; }
    maybeSingle() { return this.result(true); }
    insert() { writes += 1; throw new Error("A simulação tentou gravar."); }
    update() { writes += 1; throw new Error("A simulação tentou gravar."); }
    upsert() { writes += 1; throw new Error("A simulação tentou gravar."); }
    then(resolve, reject) { return this.result().then(resolve, reject); }
    result(single = false) {
      const rows = (tables[this.name] || []).filter((row) => this.filters.every((filter) => filter(row))).slice(0, this.maxRows);
      return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null });
    }
  }
  const db = {
    from: (name) => {
      assert.ok(!["mold_positions", "molds", "piece_type_molds", "mold_catalog"].includes(name), "O cálculo não deve consultar formas ou posições");
      return new Query(name);
    },
    rpc: (name) => name === "factory_installed_form_by_position"
      ? Promise.resolve({ data: [], error: null })
      : Promise.reject(new Error(`RPC inesperada: ${name}`)),
  };
  const result = await simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"] },
    now: new Date("2026-01-05T12:00:00.000Z"),
  });
  assert.equal(writes, 0);
  assert.equal(result.timeZone, "America/Sao_Paulo");
  assert.equal(result.orders[0].units[0].cureStartDate, "2026-01-13");
  assert.equal(result.orders[0].units[0].cureEndDate, "2026-01-14");
  assert.deepEqual(result.orders.map((entry) => [entry.orderId, entry.units[0].castDate]), [
    ["approved", "2026-01-12"], ["quoted", "2026-01-12"],
  ]);
  assert.deepEqual(result.orders.map((entry) => entry.engineeringParameterVersion), [1, 2]);
  assert.deepEqual(result.orders.map((entry) => entry.totalWeightKg), [150, 125]);
  assert.equal(result.orders[0].units[0].steps[1].plannedStartAt, "2026-01-12T10:30:00.000Z");
  assert.equal(result.orders[0].units[0].productionMinutesSnapshot, 30);
  assert.equal(result.orders[0].units[0].steps[1].durationMinutes, 30);
  assert.equal(result.orders[0].units[0].steps[1].plannedEndAt, "2026-01-12T11:00:00.000Z");
  assert.equal(result.orders[0].units[0].occupiedUntilAt, "2026-01-12T11:00:00.000Z");
  assert.equal(result.orders[0].units[0].steps[2].plannedStartAt, "2026-01-12T11:00:00.000Z");
  assert.equal(result.orders[0].units[0].steps[2].durationMinutes, 2 * 24 * 60);
  assert.equal(result.orders[0].units[0].steps[3].plannedStartAt, "2026-01-15T10:30:00.000Z");
  const rescheduledWithoutDeadlineInput = await simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"], orderId: "quoted", startDate: "2026-01-06" },
    now: new Date("2026-01-05T12:00:00.000Z"),
  });
  assert.equal(rescheduledWithoutDeadlineInput.orders.find((entry) => entry.orderId === "quoted").requestedDueDate, "2026-04-05");
  const rescheduledWithClearedDeadline = await simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"], orderId: "quoted", startDate: "2026-01-06", requestedDueDate: "" },
    now: new Date("2026-01-05T12:00:00.000Z"),
  });
  assert.equal(rescheduledWithClearedDeadline.orders.find((entry) => entry.orderId === "quoted").requestedDueDate, null);
  assert.deepEqual(result.orders[0].externalAdjustments, [{
    reason: "Manutenção elétrica",
    occurredOn: "2026-01-02",
    impactDays: 2,
  }]);
  assert.equal(result.selectedOrderIds[0], "quoted");

  // A última unidade foi retirada do pedido, mas sua concretagem já ocupou P01.
  tables.withdrawn_unit_form_events.push({
    organization_id: "org", source_allocation_id: "removed-cast", casting_completed: true,
    source_unit_id: "removed", mold_position_id: "P01", scheduled_date: "2026-01-12",
    occupied_from_at: "2026-01-05T11:00:00.000Z", occupied_until_at: "2026-01-05T19:00:00.000Z",
    mold_catalog_codes: ["LEITO_20", "LATERAL_25"],
  });
  const withRemovedCast = await simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"] },
    now: new Date("2026-01-05T12:00:00.000Z"),
  });
  assert.deepEqual(withRemovedCast.orders.map((entry) => [entry.orderId, entry.units[0].castDate]), [
    ["approved", "2026-01-13"], ["quoted", "2026-01-13"],
  ]);
  // 027: a atividade ainda não gravada entra no calendário; a peça de pedido iniciado
  // que estava atrasada e foi adiada reserva o dia novo; a carga gravada sem peça também.
  const activityOverrides = {
    exceptions: [{ id: "parada", name: "Parada", start_date: "2026-01-14", end_date: "2026-01-14", is_working: false, capacity_minutes: 0, priority: 20, is_active: true }],
    reservedUnits: [{ id: "atrasada", castDate: "2026-01-13", productionMinutes: 480 }],
    extraLoads: [{ date: "2026-01-15", minutes: 480 }],
  };
  const withActivity = await simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"] },
    now: new Date("2026-01-05T12:00:00.000Z"),
    overrides: activityOverrides,
  });
  assert.deepEqual(withActivity.orders.map((entry) => [entry.orderId, entry.units[0].castDate]), [
    ["approved", "2026-01-16"], ["quoted", "2026-01-16"],
  ]);
  // O dia gravado fora da atividade vale no lugar do calculado pelas regras, e a
  // peça planejada de pedido iniciado fora da fila continua ocupando o dia.
  const storedDay = { date: "2026-01-16", is_working: false, capacity_minutes: 0, source: "manual", exception_id: null, note: null };
  tables.production_orders.push({ id: "fora-1", organization_id: "org", order_id: "fora", planned_cast_date: "2026-01-19", production_minutes_snapshot: 480, status: "planned" });
  const withStoredDay = (fixedOrderIds) => simulateProductionOrders({
    db, organizationId: "org", input: { orderIds: ["quoted"] },
    now: new Date("2026-01-05T12:00:00.000Z"),
    overrides: { ...activityOverrides, calendarDays: [storedDay], fixedOrderIds },
  });
  const storedOnly = await withStoredDay([]);
  assert.deepEqual(storedOnly.orders.map((entry) => entry.units[0].castDate), ["2026-01-19", "2026-01-19"]);
  assert.equal(storedOnly.commitContext.calendarDays.find((day) => day.date === "2026-01-16").is_working, false);
  const withOutsideOrder = await withStoredDay(["fora"]);
  assert.deepEqual(withOutsideOrder.orders.map((entry) => entry.units[0].castDate), ["2026-01-20", "2026-01-20"]);
  assert.equal(writes, 0);
});

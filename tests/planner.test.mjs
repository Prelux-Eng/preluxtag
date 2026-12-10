import assert from "node:assert/strict";
import test from "node:test";

import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";
import { buildPlanningQueue } from "../supabase/functions/_shared/order-planning.js";
import { calculatePieceMetrics } from "../supabase/functions/_shared/piece-metrics.js";
import { planOrder } from "../supabase/functions/_shared/planner.js";

function calendar(startDate, endDate, exceptions = [], capacityMinutes = 480) {
  return buildCalendarDays({
    startDate,
    endDate,
    settings: { default_capacity_minutes: capacityMinutes },
    exceptions,
  });
}

function item({ quantity, minutes = 30, curingDays = 2, id = "item-1" }) {
  return {
    itemId: id,
    pieceTypeId: "piece-1",
    quantity,
    productionMinutesSnapshot: minutes,
    curingDays,
  };
}

function mockDb(tables) {
  class Query {
    constructor(table) {
      this.table = table;
      this.filters = [];
      this.sorts = [];
      this.maxRows = Infinity;
    }

    select() { return this; }
    eq(column, value) { this.filters.push((row) => row[column] === value); return this; }
    in(column, values) { this.filters.push((row) => values.includes(row[column])); return this; }
    gte(column, value) { this.filters.push((row) => row[column] >= value); return this; }
    lte(column, value) { this.filters.push((row) => row[column] <= value); return this; }
    order(column, { ascending = true } = {}) { this.sorts.push({ column, ascending }); return this; }
    limit(value) { this.maxRows = value; return this; }
    upsert() { return Promise.resolve({ data: null, error: null }); }
    maybeSingle() { return this.resolve(true); }
    then(resolve, reject) { return this.resolve().then(resolve, reject); }

    resolve(single = false) {
      let rows = [...(tables[this.table] || [])].filter((row) => this.filters.every((filter) => filter(row)));
      for (const { column, ascending } of this.sorts.slice().reverse()) {
        rows.sort((left, right) => String(left[column] ?? "").localeCompare(String(right[column] ?? "")) * (ascending ? 1 : -1));
      }
      rows = rows.slice(0, this.maxRows);
      return Promise.resolve({ data: single ? rows[0] || null : rows, error: null });
    }
  }

  return { from: (table) => new Query(table) };
}

test("avança início não útil, limita por posições e recusa carga acima da capacidade diária", () => {
  const days = calendar("2026-01-10", "2026-01-24");
  const first = planOrder({ calendarDays: days, startDate: "2026-01-10", planningHorizonDays: 10, items: [item({ quantity: 5, minutes: 10 })] });
  const second = planOrder({ calendarDays: days, startDate: "2026-01-10", planningHorizonDays: 10, items: [item({ quantity: 5, minutes: 900 })] });

  assert.equal(first.effectiveStartDate, "2026-01-12");
  assert.equal(first.totalPlannedQuantity, 5);
  assert.equal(first.units.filter((unit) => unit.castDate === "2026-01-12").length, 4);
  assert.equal(first.units.filter((unit) => unit.castDate === "2026-01-13").length, 1);
  assert.deepEqual(first.units.map((unit) => unit.castDate), [
    "2026-01-12", "2026-01-12", "2026-01-12", "2026-01-12", "2026-01-13",
  ]);
  assert.equal(first.dailyCapacityUsage[0].minutesUsed, 40);
  assert.equal(second.totalPlannedQuantity, 0);
  assert.equal(second.conflicts.some((conflict) => conflict.type === "capacity"), true);
  assert.equal(first.plannedEndDate, "2026-01-16");
});

test("planejador legado também soma minutos antes de alocar cada posição", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-09", [], 300),
    startDate: "2026-01-05",
    planningHorizonDays: 5,
    items: [item({ quantity: 3, minutes: 120 })],
  });

  assert.deepEqual(result.units.map((unit) => unit.castDate), [
    "2026-01-05", "2026-01-05", "2026-01-06",
  ]);
  assert.equal(result.dailyCapacityUsage[0].minutesUsed, 240);
  assert.equal(result.dailyCapacityUsage[0].remainingMinutes, 60);
});

test("cura conta fim de semana e acabamento ocorre no próximo dia útil", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-09", "2026-01-20"),
    startDate: "2026-01-09",
    planningHorizonDays: 5,
    items: [item({ quantity: 1 })],
  });

  assert.equal(result.units[0].castDate, "2026-01-09");
  assert.equal(result.units[0].cureStartDate, "2026-01-10");
  assert.equal(result.units[0].cureEndDate, "2026-01-11");
  assert.equal(result.units[0].finishDate, "2026-01-12");
});

test("prazo inviável retorna programação completa e sugere a data viável mais próxima", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-20"),
    startDate: "2026-01-05",
    dueDate: "2026-01-08",
    planningHorizonDays: 12,
    items: [item({ quantity: 5 })],
  });

  assert.equal(result.totalRemainingQuantity, 0);
  assert.equal(result.feasible, false);
  assert.equal(result.suggestedDueDate, "2026-01-09");
  assert.equal(result.conflicts.some((conflict) => conflict.type === "deadline"), true);
});

test("alocação existente ocupa somente a posição e o dia informados", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    existingAllocations: [
      { scheduled_date: "2026-01-05", position_code: "P01", production_minutes_snapshot: 30, status: "planned", order_id: "old-order" },
    ],
    items: [item({ quantity: 4 })],
  });

  assert.deepEqual(result.units.slice(0, 3).map((unit) => unit.positionCode), ["P02", "P03", "P04"]);
  assert.equal(result.units[3].castDate, "2026-01-06");
  assert.equal(result.units[3].positionCode, "P01");
});

test("conflito de posição já existente é sinalizado como plano não viável", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    existingAllocations: [
      { scheduled_date: "2026-01-05", position_code: "P01", order_id: "old-1" },
      { scheduled_date: "2026-01-05", position_code: "P01", order_id: "old-2" },
    ],
    items: [item({ quantity: 1 })],
  });

  assert.equal(result.feasible, false);
  assert.equal(result.conflicts.some((conflict) => conflict.type === "position"), true);
});

test("posição em manutenção reduz a capacidade daquele conjunto de posições", () => {
  const positions = [
    { code: "P01", status: "em_manutencao" },
    { code: "P02", status: "disponivel" },
    { code: "P03", status: "disponivel" },
    { code: "P04", status: "disponivel" },
  ];
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    positions,
    items: [item({ quantity: 4 })],
  });

  assert.equal(result.capacityPerWorkingDay, 3);
  assert.equal(result.units.filter((unit) => unit.castDate === "2026-01-05").length, 3);
  assert.equal(result.units.some((unit) => unit.positionCode === "P01"), false);
});

test("a combinação de moldes vem do pedido e qualquer posição livre pode recebê-la", () => {
  const positions = [
    { code: "P01", status: "disponivel", configuration_kind: "pilar_viga", leito_catalog_code: "LEITO_30", lateral_catalog_code: "LATERAL_40" },
    { code: "P02", status: "disponivel", configuration_kind: "pilar_viga", leito_catalog_code: "LEITO_30", lateral_catalog_code: "LATERAL_40" },
    { code: "P03", status: "disponivel", configuration_kind: "braco", braco_catalog_code: "BRACO_25X35" },
    { code: "P04", status: "disponivel" },
  ];
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    positions,
    items: [{ ...item({ quantity: 2 }), code: "VIGA-01", requiredMoldCodes: ["LEITO_25", "LATERAL_40"] }],
  });

  assert.deepEqual(result.units.map((unit) => [unit.castDate, unit.positionCode]), [
    ["2026-01-05", "P01"],
    ["2026-01-05", "P02"],
  ]);
  assert.equal(result.feasible, true);
});

test("peça sem formas vinculadas não é alocada em posição livre", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    positions: [{ code: "P01", status: "disponivel", configuration_kind: "braco", braco_catalog_code: "BRACO_25X35" }],
    items: [{ ...item({ quantity: 1 }), code: "PILAR-01", pieceKind: "pilar", requiredMoldCodes: [] }],
  });

  assert.equal(result.totalRemainingQuantity, 1);
  assert.equal(result.units.length, 0);
  assert.equal(result.feasible, false);
  assert.equal(result.conflicts.some((conflict) => conflict.type === "mold_configuration"), true);
});

test("tipo novo sem os moldes obrigatórios não é alocado em posição livre", () => {
  const result = planOrder({
    calendarDays: calendar("2026-01-05", "2026-01-12"),
    startDate: "2026-01-05",
    planningHorizonDays: 3,
    positions: DEFAULT_POSITION_CODES_FOR_TEST(),
    items: [{ ...item({ quantity: 1 }), code: "PILAR-LEGADO", requiresMoldConfig: true, requiredMoldCodes: [] }],
  });

  assert.equal(result.totalRemainingQuantity, 1);
  assert.equal(result.units.length, 0);
  assert.equal(result.conflicts.some((conflict) => conflict.type === "mold_configuration"), true);
});

function DEFAULT_POSITION_CODES_FOR_TEST() {
  return ["P01", "P02", "P03", "P04"].map((code) => ({ code, status: "disponivel" }));
}

test("fila global ordena pedidos por início e depois pela ordem de cadastro", async () => {
  const db = mockDb({
    orders: [
      { id: "order-newer", organization_id: "org-1", is_active: true, start_date: "2026-01-05", requested_due_date: null, status: "aprovado", created_at: "2026-01-05T10:00:00Z" },
      { id: "order-earlier-date", organization_id: "org-1", is_active: true, start_date: "2026-01-04", requested_due_date: null, status: "aprovado", created_at: "2026-01-05T11:00:00Z" },
      { id: "order-same-date-later", organization_id: "org-1", is_active: true, start_date: "2026-01-05", requested_due_date: null, status: "aprovado", created_at: "2026-01-05T12:00:00Z" },
    ],
    calendar_settings: [{ organization_id: "org-1", planning_horizon_days: 5, default_capacity_minutes: 480 }],
    engineering_parameter_versions: [{ id: "epv-1", organization_id: "org-1", version_number: 1, casting_start_time: "08:00:00" }],
    mold_positions: ["P01", "P02", "P03", "P04"].map((code) => ({ id: code, organization_id: "org-1", code, status: "disponivel" })),
    order_items: [
      { id: "item-newer", organization_id: "org-1", order_id: "order-newer", piece_type_id: "piece-1", quantity: 5, production_minutes_snapshot: 120, sequence: 1 },
      { id: "item-earlier-date", organization_id: "org-1", order_id: "order-earlier-date", piece_type_id: "piece-1", quantity: 1, production_minutes_snapshot: 120, sequence: 1 },
      { id: "item-same-date-later", organization_id: "org-1", order_id: "order-same-date-later", piece_type_id: "piece-1", quantity: 1, production_minutes_snapshot: 120, sequence: 1 },
    ],
    piece_types: [{ id: "piece-1", organization_id: "org-1", code: "VIGA", name: "Viga", production_minutes_per_unit: 30, curing_days: 14 }],
    production_orders: [],
    production_schedules: [],
    allocations: [],
  });

  const result = await buildPlanningQueue({ db, organizationId: "org-1", input: { orderId: "order-newer" } });
  assert.deepEqual(result.plans.map((entry) => entry.orderId), ["order-earlier-date", "order-newer", "order-same-date-later"]);
  assert.equal(result.plans[0].plan.units[0].castDate, "2026-01-05");
  assert.equal(result.plans[1].plan.units[0].castDate, "2026-01-05");
  assert.equal(result.plans[1].plan.units.at(-1).castDate, "2026-01-06");
  assert.equal(result.plans[2].plan.units[0].castDate, "2026-01-06");
  assert.equal(result.targetPlan.order.id, "order-newer");
  assert.equal(result.targetPlan.units[0].curingDays, 2);
});

test("fila usa os moldes do item do pedido e aloca qualquer posição física livre", async () => {
  const db = mockDb({
    orders: [{ id: "order-1", organization_id: "org-1", order_number: "PV-1", client_id: "client-1", is_active: true, start_date: "2026-01-05", requested_due_date: null, status: "aprovado", created_at: "2026-01-01T10:00:00Z" }],
    calendar_settings: [{ organization_id: "org-1", planning_horizon_days: 5, default_capacity_minutes: 480 }],
    engineering_parameter_versions: [{ id: "epv-1", organization_id: "org-1", version_number: 1, casting_start_time: "08:00:00" }],
    calendar_working_rules: [],
    calendar_exceptions: [],
    mold_positions: [
      { id: "p1", organization_id: "org-1", code: "P01", status: "disponivel" },
      { id: "p2", organization_id: "org-1", code: "P02", status: "disponivel", configuration_kind: "braco", braco_catalog_code: "BRACO_25X35" },
      { id: "p3", organization_id: "org-1", code: "P03", status: "disponivel", configuration_kind: "pilar_viga", leito_catalog_code: "LEITO_30", lateral_catalog_code: "LATERAL_40" },
      { id: "p4", organization_id: "org-1", code: "P04", status: "disponivel", configuration_kind: "pilar_viga", leito_catalog_code: "LEITO_25", lateral_catalog_code: "LATERAL_50" },
    ],
    order_items: [{ id: "item-1", organization_id: "org-1", order_id: "order-1", piece_type_id: "piece-1", quantity: 1, production_minutes_snapshot: 30, sequence: 1 }],
    piece_types: [{ id: "piece-1", organization_id: "org-1", code: "VIGA-01", name: "Viga 01", piece_kind: "viga", production_minutes_per_unit: 30 }],
    piece_type_molds: [
      { organization_id: "org-1", piece_type_id: "piece-1", role: "leito", catalog_code: "LEITO_25" },
      { organization_id: "org-1", piece_type_id: "piece-1", role: "lateral", catalog_code: "LATERAL_40" },
    ],
    production_orders: [],
    production_schedules: [],
    allocations: [],
  });

  const result = await buildPlanningQueue({ db, organizationId: "org-1", input: { orderId: "order-1" } });
  assert.deepEqual(result.targetPlan.units.map((unit) => unit.positionCode), ["P01"]);
  assert.equal(result.targetPlan.feasible, true);
});

test("exceção de calendário afeta concretagem e acabamento, mas não a cura", () => {
  const days = calendar("2026-01-05", "2026-01-16", [{
    id: "holiday-1",
    name: "Feriado",
    start_date: "2026-01-06",
    end_date: "2026-01-06",
    is_working: false,
    priority: 10,
  }]);
  const result = planOrder({ calendarDays: days, startDate: "2026-01-05", planningHorizonDays: 5, items: [item({ quantity: 1 })] });

  assert.equal(result.units[0].castDate, "2026-01-05");
  assert.equal(result.units[0].cureStartDate, "2026-01-06");
  assert.equal(result.units[0].cureEndDate, "2026-01-07");
  assert.equal(result.units[0].finishDate, "2026-01-08");
});

test("volume e peso usam dimensões em cm e densidade de 2,5 g/cm³", () => {
  const result = calculatePieceMetrics({ x: 100, y: 200, z: 300 });
  assert.equal(result.volumeCm3, 6_000_000);
  assert.equal(result.volumeM3, 6);
  assert.equal(result.weightKg, 15_000);
  assert.equal(result.densityGPerCm3, 2.5);
});

test("dimensões nulas, negativas ou não numéricas são recusadas", () => {
  assert.throws(() => calculatePieceMetrics({ x: 0, y: 20, z: 30 }), /Dimensão X/);
  assert.throws(() => calculatePieceMetrics({ x: 10, y: -1, z: 30 }), /Dimensão Y/);
  assert.throws(() => calculatePieceMetrics({ x: 10, y: 20, z: "abc" }), /Dimensão Z/);
});

test("prévia usa o horário de início da versão de Engenharia do pedido ou, sem vínculo, a atual", async () => {
  const tables = (order) => ({
    orders: [{ id: "order-1", organization_id: "org-1", order_number: "PV-1", client_id: "client-1", is_active: true, start_date: "2026-01-05", requested_due_date: null, status: "aprovado", created_at: "2026-01-01T10:00:00Z", ...order }],
    calendar_settings: [{ organization_id: "org-1", planning_horizon_days: 5, default_capacity_minutes: 480 }],
    engineering_parameter_versions: [
      { id: "epv-old", organization_id: "org-1", version_number: 1, casting_start_time: "07:00:00" },
      { id: "epv-new", organization_id: "org-1", version_number: 2, casting_start_time: "09:30:00" },
    ],
    calculation_constants: [{ organization_id: "org-1", constant_key: "casting_start_hour", numeric_value: 8, unit: "h" }],
    mold_positions: ["P01", "P02", "P03", "P04"].map((code) => ({ id: code, organization_id: "org-1", code, status: "disponivel" })),
    order_items: [{ id: "item-1", organization_id: "org-1", order_id: "order-1", piece_type_id: "piece-1", quantity: 1, production_minutes_snapshot: 30, sequence: 1 }],
    piece_types: [{ id: "piece-1", organization_id: "org-1", code: "VIGA", name: "Viga", production_minutes_per_unit: 30, curing_days: 2 }],
    production_orders: [],
    production_schedules: [],
    allocations: [],
  });
  const castStart = async (order) => {
    const result = await buildPlanningQueue({ db: mockDb(tables(order)), organizationId: "org-1", input: { orderId: "order-1" } });
    const step = result.targetPlan.units[0].steps.find((entry) => entry.stepKind === "concretagem");
    return new Date(step.plannedStartAt).toISOString();
  };

  // 2026-01-05 em America/Sao_Paulo (UTC-3); a constante antiga (08:00) é ignorada.
  assert.equal(await castStart({ engineering_parameter_version_id: "epv-old" }), "2026-01-05T10:00:00.000Z");
  assert.equal(await castStart({ engineering_parameter_version_id: null }), "2026-01-05T12:30:00.000Z");
});

import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";
import { applyCalendarActivity } from "../supabase/functions/_shared/calendar-activity-service.js";
import { buildDailyProductionSteps } from "../supabase/functions/_shared/production-phases.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const TZ = "America/Sao_Paulo";

/** Banco falso com o subconjunto do PostgREST que o serviço usa. */
function fakeDatabase(tables, rpcResult, failingTables = []) {
  const calls = [];
  class Query {
    constructor(name) { this.name = name; this.filters = []; this.from = 0; this.to = Infinity; }
    select() { return this; }
    update(values) { calls.push({ name: `update:${this.name}`, params: values }); this.updating = true; return this; }
    eq(key, value) { this.filters.push((row) => row[key] === value); return this; }
    in(key, values) { this.filters.push((row) => values.includes(row[key])); return this; }
    gte(key, value) { this.filters.push((row) => row[key] >= value); return this; }
    lte(key, value) { this.filters.push((row) => row[key] <= value); return this; }
    order() { return this; }
    limit(count) { this.to = Math.min(this.to, count - 1); return this; }
    range(from, to) { this.from = from; this.to = to; return this; }
    maybeSingle() { this.single = true; return this; }
    then(resolve, reject) {
      if (failingTables.includes(this.name)) {
        return Promise.resolve({ data: null, error: { message: "conexão perdida" } }).then(resolve, reject);
      }
      if (this.updating) return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      const rows = (tables[this.name] || []).filter((row) => this.filters.every((filter) => filter(row)))
        .slice(this.from, this.to + 1);
      return Promise.resolve({ data: this.single ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
    }
  }
  return {
    calls,
    from: (name) => new Query(name),
    rpc: (name, params) => {
      calls.push({ name, params });
      return Promise.resolve(rpcResult(name, params));
    },
  };
}

const HOLIDAY = { name: "Feriado", kind: "feriado", start_date: "2027-03-15", end_date: "2027-03-15", is_working: false, capacity_minutes: 0, priority: 20, notes: null };
const ENGINEERING = {
  id: "v1", organization_id: ORG, version_number: 1, preparation_workdays: 5, ready_mold_preparation_workdays: 1,
  casting_workdays: 1, curing_calendar_days: 2, finishing_workdays: 1, max_castings_per_workday: 4,
  maximum_order_calendar_days: 90, casting_start_time: "08:00:00", concrete_density_kg_m3: 2500,
};

/** Pedido aprovado, ainda não iniciado, com uma peça concretada em 15/03/2027. */
function queueTables({ storedDays = null, engineering = [] } = {}) {
  const baseDays = buildCalendarDays({ startDate: "2027-03-01", endDate: "2027-05-31", settings: { default_capacity_minutes: 480 } });
  const { steps } = buildDailyProductionSteps({
    castDate: "2027-03-15", finishDate: "2027-03-18",
    preparationDates: ["2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12"],
    calendarDays: baseDays, productionMinutes: 120, curingDays: 2, timeZone: TZ, castStartTime: "08:00",
  });
  return {
    factory_plan_revisions: [{ organization_id: ORG, revision: 7 }],
    organizations: [{ id: ORG, timezone: TZ }],
    calendar_settings: [{ organization_id: ORG, default_capacity_minutes: 480, planning_horizon_days: 365 }],
    calendar_working_rules: [],
    calculation_constants: [],
    engineering_parameter_versions: engineering,
    calendar_exceptions: [],
    orders: [{
      id: "pedido", organization_id: ORG, order_number: "1234567890", status: "aprovado", is_active: true,
      start_date: "2027-03-01", requested_due_date: null, approved_at: "2027-02-20T12:00:00Z", created_at: "2027-02-20T12:00:00Z",
      engineering_parameter_version_id: engineering.length ? "v1" : null,
    }],
    order_items: [{ id: "item", organization_id: ORG, order_id: "pedido", piece_type_id: "tipo", quantity: 1, sequence: 1, production_minutes_snapshot: 120, mold_ready: false }],
    piece_types: [{ id: "tipo", organization_id: ORG, piece_kind: "viga", dimension_x_cm: 20, dimension_y_cm: 100, dimension_z_cm: 25, production_minutes_per_unit: 120, custom_fields: null }],
    delay_adjustments: [],
    production_orders: [{
      id: "peca", organization_id: ORG, order_id: "pedido", order_item_id: "item", unit_sequence: 1,
      planned_cast_date: "2027-03-15", planned_finish_date: "2027-03-18", curing_days: 2,
      production_minutes_snapshot: 120, preparation_group_key: "pilar|1", preparation_workdays: 5, status: "planned",
    }],
    production_order_steps: steps.map((step) => ({
      id: `etapa-${step.stepKind}`, organization_id: ORG, production_order_id: "peca", step_kind: step.stepKind,
      sequence: step.sequence, status: "planned", planned_start_at: step.plannedStartAt,
      planned_end_at: step.plannedEndAt, duration_minutes: step.durationMinutes,
    })),
    production_schedules: [{ organization_id: ORG, order_id: "pedido", work_date: "2027-03-15", planned_minutes: 120, status: "planned" }],
    allocations: [],
    calendar_days: (storedDays || baseDays).map((day) => ({ organization_id: ORG, ...day })),
    production_capacity_events: [],
    withdrawn_unit_form_events: [],
  };
}

const savedActivity = (name, params) => ({
  data: { activity: { id: params.p_activity.id, kind: "feriado", is_active: true }, scheduledUnitCount: params.p_plans.length, revision: 8 },
  error: null,
});

const saveHoliday = (db) => applyCalendarActivity({
  db,
  organizationId: ORG,
  mode: "save",
  record: HOLIDAY,
  now: new Date("2027-03-01T12:00:00.000Z"),
  newId: () => "22222222-2222-4222-8222-222222222222",
});

test("sem simulação da fila a atividade é gravada e as peças aprovadas são adiadas", async () => {
  // Sem Engenharia a simulação da fila falha por falta de dados.
  const db = fakeDatabase(queueTables(), savedActivity);
  const result = await saveHoliday(db);
  assert.equal(db.calls.length, 1);
  const { params } = db.calls[0];
  assert.equal(params.p_expected_revision, 7);
  assert.deepEqual(params.p_activity.keepOrderIds, ["pedido"]);
  assert.deepEqual(params.p_plans, []);
  assert.equal(params.p_unit_shifts.length, 1);
  assert.equal(params.p_unit_shifts[0].castDate, "2027-03-16");
  assert.equal(params.p_calendar_days.find((day) => day.date === "2027-03-15").is_working, false);
  assert.equal(result.planning.queueReplanned, false);
  assert.equal(result.planning.shiftedUnitCount, 1);
  assert.match(result.planning.warning, /não foi replanejada/);
  assert.match(result.planning.warning, /Engenharia/);
});

test("a fila é replanejada sobre o calendário gravado fora da atividade", async () => {
  // 08/03 está gravado como parado, embora as regras o tornem útil.
  const storedDays = buildCalendarDays({ startDate: "2027-03-01", endDate: "2027-05-31", settings: { default_capacity_minutes: 480 } })
    .map((day) => day.date === "2027-03-08" ? { ...day, is_working: false, capacity_minutes: 0, source: "manual" } : day);
  const db = fakeDatabase(queueTables({ storedDays, engineering: [ENGINEERING] }), savedActivity);
  const result = await saveHoliday(db);
  const rpcCalls = db.calls.filter((call) => call.name === "apply_calendar_activity");
  assert.equal(rpcCalls.length, 1);
  const { params } = rpcCalls[0];
  assert.deepEqual(params.p_activity.keepOrderIds, []);
  assert.deepEqual(params.p_unit_shifts, []);
  assert.deepEqual(params.p_plans.map((plan) => plan.orderId), ["pedido"]);
  assert.equal(params.p_plans[0].plan.units[0].castDate, "2027-03-09");
  assert.equal(params.p_calendar_days.find((day) => day.date === "2027-03-08").is_working, false);
  assert.equal(params.p_calendar_days.find((day) => day.date === "2027-03-15").is_working, false);
  assert.equal(result.planning.queueReplanned, true);
  assert.equal(result.planning.replannedOrderCount, 1);
});

test("falha de leitura na simulação não grava a atividade", async () => {
  const db = fakeDatabase(queueTables({ engineering: [ENGINEERING] }), savedActivity, ["order_items"]);
  await assert.rejects(() => saveHoliday(db), (error) => error.status === 500 && /itens/.test(error.message));
  assert.equal(db.calls.filter((call) => call.name === "apply_calendar_activity").length, 0);
});

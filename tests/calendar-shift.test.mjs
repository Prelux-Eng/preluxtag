import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";
import { CalendarShiftError, planCalendarShifts } from "../supabase/functions/_shared/calendar-shift.js";
import { buildDailyProductionSteps } from "../supabase/functions/_shared/production-phases.js";

// Março de 2027: segunda 01, sábado 06, segunda 08. Fuso de São Paulo, UTC-3.
const TZ = "America/Sao_Paulo";
const PREP = ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"];

function calendar(exceptions = []) {
  return buildCalendarDays({
    startDate: "2027-02-01",
    endDate: "2027-12-31",
    settings: { default_capacity_minutes: 480 },
    exceptions,
  });
}

function off(date) {
  return { id: `off-${date}`, name: "Feriado", start_date: date, end_date: date, is_working: false, capacity_minutes: 0, priority: 20 };
}

function unit({
  id,
  orderId = "pedido-1",
  castDate = "2027-03-08",
  finishDate = "2027-03-11",
  prepDates = PREP,
  minutes = 120,
  group = "pilar|secao-1",
  status = "in_progress",
  stepStatus = {},
}) {
  const { steps } = buildDailyProductionSteps({
    castDate,
    finishDate,
    preparationDates: prepDates,
    calendarDays: calendar(),
    productionMinutes: minutes,
    curingDays: 2,
    timeZone: TZ,
    castStartTime: "08:00",
    preparationWorkdays: prepDates.length || 5,
  });
  return {
    id,
    orderId,
    orderNumber: "1234567890",
    status,
    castDate,
    finishDate,
    curingDays: 2,
    productionMinutes: minutes,
    preparationGroupKey: group,
    preparationWorkdays: 5,
    finishingWorkdays: 1,
    castStartTime: "08:00",
    steps: steps.map((step) => ({
      id: `${id}-${step.stepKind}`,
      stepKind: step.stepKind,
      sequence: step.sequence,
      status: stepStatus[step.stepKind] || "planned",
      plannedStartAt: step.plannedStartAt,
      plannedEndAt: step.plannedEndAt,
      durationMinutes: step.durationMinutes,
    })),
  };
}

const changeFor = (result, unitId) => result.changes.find((change) => change.unitId === unitId);
const stepFor = (change, kind) => change.steps.find((step) => step.stepKind === kind);

test("feriado no dia da concretagem leva a concretagem e o que vem depois para o próximo dia útil", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done", concretagem: "in_progress" } })],
    timeZone: TZ,
  });
  const change = changeFor(result, "a");
  assert.equal(change.castDate, "2027-03-09");
  assert.equal(change.finishDate, "2027-03-12");
  assert.equal(stepFor(change, "preparacao"), undefined, "preparação concluída não muda");
  assert.equal(stepFor(change, "concretagem").plannedStartAt, "2027-03-09T11:00:00.000Z");
  assert.equal(stepFor(change, "cura").plannedStartAt, "2027-03-09T13:00:00.000Z");
  assert.equal(stepFor(change, "cura").plannedEndAt, "2027-03-11T13:00:00.000Z");
  assert.equal(stepFor(change, "acabamento").plannedStartAt, "2027-03-12T11:00:00.000Z");
  assert.equal(result.orders[0].plannedEndDate, "2027-03-12");
});

test("preparação em andamento atravessando um feriado termina um dia útil depois", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-03")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "in_progress" } })],
    timeZone: TZ,
  });
  const change = changeFor(result, "a");
  const preparation = stepFor(change, "preparacao");
  assert.equal(preparation.plannedStartAt, "2027-03-01T11:00:00.000Z", "a etapa em andamento não recomeça");
  assert.equal(preparation.plannedEndAt, "2027-03-08T19:00:00.000Z");
  assert.equal(change.castDate, "2027-03-09");
});

test("preparação ainda não iniciada do pedido em produção também é prolongada", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-03")]),
    units: [unit({ id: "a", status: "planned" })],
    timeZone: TZ,
  });
  const change = changeFor(result, "a");
  assert.equal(stepFor(change, "preparacao").plannedEndAt, "2027-03-08T19:00:00.000Z");
  assert.equal(change.castDate, "2027-03-09");
});

test("preparação que começaria no feriado passa a começar no dia útil seguinte", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-01")]),
    units: [unit({ id: "a", status: "planned" })],
    timeZone: TZ,
  });
  const preparation = stepFor(changeFor(result, "a"), "preparacao");
  assert.equal(preparation.plannedStartAt, "2027-03-02T11:00:00.000Z");
  assert.equal(preparation.plannedEndAt, "2027-03-08T19:00:00.000Z");
});

test("a peça seguinte do mesmo tipo e seção espera a preparação prolongada", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-03")]),
    units: [
      unit({ id: "a", status: "planned" }),
      unit({ id: "b", prepDates: [], status: "planned" }),
    ],
    timeZone: TZ,
  });
  assert.equal(changeFor(result, "a").castDate, "2027-03-09");
  assert.equal(changeFor(result, "b").castDate, "2027-03-09");
});

test("a peça deslocada não toma o lugar de outra que continua válida", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [
      unit({ id: "x", minutes: 400, stepStatus: { preparacao: "done" } }),
      unit({ id: "y", orderId: "pedido-2", castDate: "2027-03-09", finishDate: "2027-03-12", minutes: 400, group: "viga|secao-1", stepStatus: { preparacao: "done" } }),
    ],
    timeZone: TZ,
  });
  assert.equal(changeFor(result, "x").castDate, "2027-03-10");
  assert.equal(changeFor(result, "y"), undefined);
});

test("a carga fixa de outros pedidos é respeitada", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done" } })],
    fixedLoads: [{ date: "2027-03-09", minutes: 400 }],
    timeZone: TZ,
  });
  assert.equal(changeFor(result, "a").castDate, "2027-03-10");
});

test("feriado no dia do acabamento move só o acabamento", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-11")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done", concretagem: "done", cura: "in_progress" } })],
    timeZone: TZ,
  });
  const change = changeFor(result, "a");
  assert.equal(change.castDate, "2027-03-08");
  assert.equal(change.finishDate, "2027-03-12");
  assert.deepEqual(change.steps.map((step) => step.stepKind), ["acabamento"]);
});

test("concretagem concluída em dia que perde a capacidade impede a atividade", () => {
  assert.throws(() => planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done", concretagem: "done" } })],
    timeZone: TZ,
  }), (error) => error instanceof CalendarShiftError && /08\/03\/2027/.test(error.message));
});

test("redução de capacidade abaixo da carga desloca só o que não cabe", () => {
  const reduced = { ...off("2027-03-08"), is_working: true, capacity_minutes: 200 };
  const result = planCalendarShifts({
    calendarDays: calendar([reduced]),
    units: [
      unit({ id: "a", stepStatus: { preparacao: "done" } }),
      unit({ id: "b", prepDates: [], stepStatus: {} }),
    ],
    timeZone: TZ,
  });
  assert.equal(changeFor(result, "a"), undefined);
  assert.equal(changeFor(result, "b").castDate, "2027-03-09");
});

test("dia extra não antecipa nenhuma etapa", () => {
  const extra = { id: "extra", name: "Sábado extra", start_date: "2027-03-06", end_date: "2027-03-06", is_working: true, capacity_minutes: 480, priority: 20 };
  const result = planCalendarShifts({
    calendarDays: calendar([extra]),
    units: [unit({
      id: "a",
      prepDates: ["2027-03-03", "2027-03-04", "2027-03-05", "2027-03-08", "2027-03-09"],
      castDate: "2027-03-10",
      finishDate: "2027-03-15",
      stepStatus: { preparacao: "in_progress" },
    })],
    timeZone: TZ,
  });
  assert.deepEqual(result.changes, []);
});

test("sem dia útil com capacidade a atividade é recusada", () => {
  assert.throws(() => planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]).filter((day) => day.date <= "2027-03-08"),
    units: [unit({ id: "a", stepStatus: { preparacao: "done" } })],
    timeZone: TZ,
  }), CalendarShiftError);
});

test("só mudam as peças com etapa em dia alterado pela atividade", () => {
  // Plano antigo gravado com o turno às 09:00, fora dos dias da atividade; a Engenharia hoje diz 08:00.
  const legacy = unit({ id: "antiga", orderId: "pedido-2", castDate: "2027-03-22", finishDate: "2027-03-25",
    prepDates: ["2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18", "2027-03-19"], group: "viga|secao-2",
    stepStatus: { preparacao: "in_progress" } });
  for (const step of legacy.steps) {
    step.plannedStartAt = new Date(Date.parse(step.plannedStartAt) + 3_600_000).toISOString();
    step.plannedEndAt = new Date(Date.parse(step.plannedEndAt) + 3_600_000).toISOString();
  }
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done" } }), legacy],
    timeZone: TZ,
    changedDates: new Set(["2027-03-08"]),
  });
  assert.deepEqual(result.changes.map((change) => change.unitId), ["a"]);
  assert.equal(changeFor(result, "a").castDate, "2027-03-09");
});

test("a lista de dias alterados limita a verificação da concretagem concluída", () => {
  const result = planCalendarShifts({
    calendarDays: calendar([off("2027-03-08")]),
    units: [unit({ id: "a", stepStatus: { preparacao: "done", concretagem: "done" } })],
    timeZone: TZ,
    changedDates: new Set(["2027-03-10"]),
  });
  assert.deepEqual(result.changes, []);
});

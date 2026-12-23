import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";
import { simulateProject } from "../supabase/functions/_shared/project-domain.js";
import { buildDailyProductionSteps } from "../supabase/functions/_shared/production-phases.js";
import { validateEngineeringParameters } from "../supabase/functions/_shared/engineering-domain.js";

const calendarDays = buildCalendarDays({ startDate: "2026-01-05", endDate: "2026-06-30", settings: { default_capacity_minutes: 480 } });
const parameters = {
  preparationWorkdays: 5, readyMoldPreparationWorkdays: 1, castingWorkdays: 1, curingCalendarDays: 2,
  finishingWorkdays: 1, maxCastingsPerWorkday: 4, maximumOrderCalendarDays: 90, castingStartTime: "08:00", concreteDensityKgM3: 2500,
};
const piece = (extra = {}) => ({
  id: "item", pieceTypeId: "pilar", pieceKind: "pilar", quantity: 2, sequence: 1,
  dimensionXcm: 40, dimensionYcm: 100, dimensionZcm: 40, productionMinutesSnapshot: 120, ...extra,
});
const plan = (items, extra = {}) => simulateProject({
  calendarDays,
  orders: [{ id: "A", status: "aprovado", startDate: "2026-01-05", approvedAt: "2026-01-01", items, engineeringParameters: parameters, ...extra }],
}).orders[0];

test("com forma pronta a preparação dura 1 dia útil, antes da concretagem", () => {
  const result = plan([piece({ moldReady: true })]);
  assert.deepEqual(result.units[0].preparationDates, ["2026-01-05"]);
  assert.equal(result.units[0].castDate, "2026-01-06");
  assert.ok(result.units.every((unit) => unit.preparationWorkdays === 1 && unit.moldReady));
  assert.equal(result.units.filter((unit) => unit.preparationRequired).length, 1);
});

test("sem forma pronta a forma é preparada em 5 dias úteis", () => {
  for (const extra of [{ moldReady: false }, {}]) {
    const result = plan([piece(extra)]);
    assert.deepEqual(result.units[0].preparationDates, ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"]);
    assert.equal(result.units[0].castDate, "2026-01-12");
    assert.ok(result.units.every((unit) => unit.preparationWorkdays === 5 && !unit.moldReady));
  }
});

test("na mesma seção com respostas diferentes vale o prazo mais longo", () => {
  const result = plan([
    piece({ moldReady: true }),
    piece({ id: "item2", sequence: 2, dimensionYcm: 200, moldReady: false }),
  ]);
  assert.equal(result.units.filter((unit) => unit.preparationRequired).length, 1);
  assert.equal(result.units[0].preparationDates.length, 5);
  assert.ok(result.units.every((unit) => unit.preparationWorkdays === 5 && !unit.moldReady));
});

test("seções diferentes seguem cada uma a sua resposta", () => {
  const result = plan([
    piece({ moldReady: true }),
    piece({ id: "item2", sequence: 2, dimensionXcm: 30, moldReady: false }),
  ]);
  const byItem = (id) => result.units.find((unit) => unit.itemId === id && unit.preparationRequired);
  assert.equal(byItem("item").preparationDates.length, 1);
  assert.equal(byItem("item2").preparationDates.length, 5);
});

test("o prazo curto vem da versão de Engenharia", () => {
  const result = plan([piece({ moldReady: true })], { engineeringParameters: { ...parameters, readyMoldPreparationWorkdays: 2 } });
  assert.deepEqual(result.units[0].preparationDates, ["2026-01-05", "2026-01-06"]);
});

test("etapas diárias aceitam a preparação de 1 dia útil", () => {
  const unit = plan([piece({ moldReady: true })]).units[0];
  const phases = buildDailyProductionSteps({
    castDate: unit.castDate, finishDate: unit.finishDate, preparationDates: unit.preparationDates,
    preparationWorkdays: unit.preparationWorkdays, calendarDays, productionMinutes: 120,
  });
  assert.equal(phases.steps[0].stepKind, "preparacao");
  assert.equal(phases.steps[0].plannedStartAt, "2026-01-05T11:00:00.000Z");
  assert.equal(phases.steps[0].plannedEndAt, "2026-01-05T19:00:00.000Z");
});

test("parâmetro da forma pronta: padrão 1 e nunca maior que a preparação completa", () => {
  const { readyMoldPreparationWorkdays: _ignored, ...legacy } = parameters;
  assert.equal(validateEngineeringParameters(legacy).readyMoldPreparationWorkdays, 1);
  assert.throws(() => validateEngineeringParameters({ ...parameters, readyMoldPreparationWorkdays: 6 }), /não pode durar mais/);
  assert.throws(() => validateEngineeringParameters({ ...parameters, readyMoldPreparationWorkdays: 0 }), /inteiro maior que zero/);
});

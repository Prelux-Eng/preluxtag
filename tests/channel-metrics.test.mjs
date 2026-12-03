import test from "node:test";
import assert from "node:assert/strict";
import { calculateChannelMetrics, normalizeChannelGeometry } from "../supabase/functions/_shared/channel-metrics.js";
import { simulateProject } from "../supabase/functions/_shared/project-domain.js";
import { buildCalendarDays } from "../supabase/functions/_shared/calendar.js";

const section = { lengthCm: 100, outerTopWidthCm: 40, outerHeightCm: 30, innerTopWidthCm: 30, innerHeightCm: 25 };
test("calhas usam o volume líquido de concreto, com comprimento em cm e volume em m³", () => {
  const cases = [
    ["u_retangular", {}, 0.045],
    ["trapezoidal", { outerBottomWidthCm: 30, innerBottomWidthCm: 20 }, 0.0425],
    ["v", {}, 0.0225],
    ["semicircular", { outerRadiusCm: 20, innerRadiusCm: 15 }, Math.PI * 175 / 20000],
    ["semieliptica", {}, Math.PI * 450 / 40000],
    ["personalizada", { netAreaCm2: 450 }, 0.045],
  ];
  for (const [profile, dimensions, expected] of cases) {
    const result = calculateChannelMetrics({ ...section, ...dimensions, profile });
    assert.ok(Math.abs(result.volumeM3 - expected) < 1e-10, profile);
    assert.ok(Math.abs(result.weightKg - expected * 2500) < 1e-8, profile);
  }
});
test("vãos impossíveis e áreas maiores que o envelope são recusados", () => {
  for (const input of [
    { ...section, profile: "u_retangular", innerTopWidthCm: 45 },
    { ...section, profile: "trapezoidal", outerBottomWidthCm: 10, innerBottomWidthCm: 25 },
    { ...section, profile: "personalizada", netAreaCm2: 2000 },
    { ...section, profile: "semicircular", outerRadiusCm: 15, innerRadiusCm: 20 },
    { ...section, profile: "u_retangular", lengthCm: 0 },
  ]) assert.throws(() => calculateChannelMetrics(input));
});
test("a correspondência da forma usa somente medidas relevantes normalizadas", () => {
  assert.deepEqual(normalizeChannelGeometry({ ...section, profile: "u_retangular", lengthCm: "100", unused: 1 }),
    normalizeChannelGeometry({ ...section, profile: "u_retangular" }));
});
function scenario(codes) {
  return simulateProject({
    calendarDays: buildCalendarDays({ startDate: "2026-01-05", endDate: "2026-03-31", settings: { default_capacity_minutes: 480 } }),
    positions: ["P01", "P02", "P03", "P04"].map(code => ({ code, status: "disponivel" })),
    orders: [{ id: "order", status: "aprovado", startDate: "2026-01-05", requestedDueDate: "2026-03-31", items: [{
      id: "item", pieceTypeId: "calha", pieceKind: "calha", quantity: 3, sequence: 1,
      productionMinutesSnapshot: 120, requiredMoldCodes: codes, channelGeometry: { ...section, profile: "u_retangular" },
    }] }],
  });
}
test("calha sem forma não reserva posições nem inventa prazo", () => {
  const order = scenario([]).orders[0];
  assert.equal(order.units.length, 0);
  assert.equal(order.conflicts.length, 3);
  assert.ok(order.conflicts.every(conflict => conflict.type === "mold"));
});
test("uma forma própria produz sequencialmente e recebe preparação antes da primeira concretagem", () => {
  const order = scenario(["CALHA_TESTE"]).orders[0];
  assert.equal(order.units.length, 3);
  assert.equal(new Set(order.units.map(unit => unit.positionCode)).size, 1);
  assert.equal(new Set(order.units.map(unit => unit.castDate)).size, 3);
  assert.equal(order.units[0].preparationDates.length, 5);
  assert.equal(order.units[1].preparationDates.length, 0);
});

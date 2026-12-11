import test from "node:test";
import assert from "node:assert/strict";
import { nextProductionStep, productionReversal } from "../dist/js/domain/production-progress.js";

const leader = { order_id: "A", preparation_group_key: "pilar:40x40", status: "planned", steps: [{ id: "prep", step_kind: "preparacao", status: "planned" }] };
const follower = { order_id: "A", preparation_group_key: "pilar:40x40", status: "planned", steps: [{ id: "cast", step_kind: "concretagem", status: "planned" }] };
test("unidades aguardam a preparação compartilhada antes da concretagem", () => {
  assert.equal(nextProductionStep(follower, [leader, follower]).step_kind, "preparacao");
  assert.equal(nextProductionStep(follower, [leader, follower]).waitingForSharedPreparation, true);
});
test("preparação concluída permite mostrar a concretagem em andamento", () => {
  const prepared = { ...leader, steps: [{ ...leader.steps[0], status: "done" }] };
  const casting = { ...follower, steps: [{ ...follower.steps[0], status: "in_progress", actual_start_at: "2026-12-10T13:00:00Z" }] };
  assert.equal(nextProductionStep(casting, [prepared, casting]).status, "in_progress");
  assert.equal(nextProductionStep(casting, [prepared, casting]).actual_start_at, "2026-12-10T13:00:00Z");
});
test("preparação de outro pedido ou grupo não bloqueia a unidade", () => {
  assert.equal(nextProductionStep({ ...follower, order_id: "B" }, [leader]).id, "cast");
  assert.equal(nextProductionStep({ ...follower, preparation_group_key: "viga:40x40" }, [leader]).id, "cast");
});

const completed = (id, kind, sequence) => ({ id, step_kind: kind, sequence, status: "done", actual_end_at: "2026-12-10T13:00:00Z" });
const inProduction = { status: "em_producao" };
test("a correção aponta a última conclusão e também aparece para peça e pedido prontos", () => {
  const unit = { id: "u", order_id: "A", status: "pronta", steps: [completed("cast", "concretagem", 1), completed("cure", "cura", 2), completed("finish", "acabamento", 3)] };
  assert.equal(productionReversal(unit, [unit], { status: "concluido" }).step.id, "finish");
  assert.equal(productionReversal(unit, [unit], { status: "concluido" }).blockedReason, "");
});
test("uma peça seguidora permite desfazer a preparação do grupo inteiro", () => {
  const prepared = { ...leader, id: "leader", steps: [completed("prep", "preparacao", 1)] };
  const casting = { ...follower, id: "follower", steps: [{ id: "cast", step_kind: "concretagem", sequence: 1, status: "in_progress", actual_start_at: "2026-12-10T13:00:00Z" }] };
  const correction = productionReversal(casting, [prepared, casting], inProduction);
  assert.equal(correction.step.id, "prep");
  assert.equal(correction.affectedUnitCount, 2);
  assert.equal(correction.blockedReason, "");
});
test("a preparação não pode voltar se outra peça do grupo já concluiu concretagem", () => {
  const prepared = { ...leader, id: "leader", steps: [completed("prep", "preparacao", 1)] };
  const cast = { ...follower, id: "follower", steps: [completed("cast", "concretagem", 1)] };
  assert.match(productionReversal(prepared, [prepared, cast], inProduction).blockedReason, /primeiro/);
  assert.equal(productionReversal(cast, [prepared, cast], inProduction).step.id, "cast");
});
test("uma etapa posterior iniciada bloqueia a correção, enquanto uma etapa ainda planejada permite", () => {
  const unit = { id: "u", status: "in_progress", steps: [completed("cure", "cura", 2), { id: "finish", step_kind: "acabamento", sequence: 3, status: "in_progress" }] };
  assert.match(productionReversal(unit, [unit], inProduction).blockedReason, /primeiro/);
  unit.steps[1].status = "planned";
  assert.equal(productionReversal(unit, [unit], inProduction).blockedReason, "");
});
test("pedido entregue/cancelado, unidade retirada e etapas sem conclusão não oferecem correção", () => {
  const unit = { id: "u", status: "in_progress", steps: [completed("cure", "cura", 2)] };
  for (const status of ["entregue", "cancelado", "orcamento"]) assert.equal(productionReversal(unit, [unit], { status }), null);
  for (const status of ["cancelled", "scrapped"]) assert.equal(productionReversal({ ...unit, status }, [unit], inProduction), null);
  assert.equal(productionReversal({ ...unit, steps: [] }, [], inProduction), null);
});

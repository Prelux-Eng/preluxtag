import test from "node:test";
import assert from "node:assert/strict";
import { nextProductionStep } from "../dist/js/domain/production-progress.js";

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

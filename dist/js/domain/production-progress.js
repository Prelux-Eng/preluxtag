/** A preparação é compartilhada; nenhuma unidade entra em concretagem antes dela. */
export function nextProductionStep(unit, units = []) {
  const next = (unit.steps || []).find((step) => step.status !== "done");
  if (next?.step_kind !== "concretagem" || !unit.preparation_group_key) return next;
  const pending = units.filter((candidate) => candidate.order_id === unit.order_id &&
    candidate.preparation_group_key === unit.preparation_group_key &&
    !["cancelled", "scrapped"].includes(candidate.status))
    .flatMap((candidate) => candidate.steps || [])
    .find((step) => step.step_kind === "preparacao" && !["done", "cancelled"].includes(step.status));
  return pending ? { ...pending, waitingForSharedPreparation: true } : next;
}

/** A última conclusão local ou a preparação compartilhada que iniciou esta peça. */
export function productionReversal(unit, units = [], order = {}) {
  if (["cancelled", "scrapped"].includes(unit.status) ||
      !["aprovado", "atrasado", "em_producao", "concluido"].includes(order.status)) return null;
  const group = unit.preparation_group_key ? units.filter((candidate) =>
    candidate.order_id === unit.order_id && candidate.preparation_group_key === unit.preparation_group_key &&
    !["cancelled", "scrapped"].includes(candidate.status)) : [unit];
  let owner = unit;
  let step = [...(unit.steps || [])].sort((a, b) => b.sequence - a.sequence).find((entry) => entry.status === "done");
  if (!step) {
    owner = group.find((candidate) => (candidate.steps || []).some((entry) => entry.step_kind === "preparacao" && entry.status === "done"));
    step = owner?.steps.find((entry) => entry.step_kind === "preparacao" && entry.status === "done");
  }
  if (!step?.actual_end_at) return null;
  const affected = step.step_kind === "preparacao" ? group : [owner];
  const blocked = affected.some((candidate) => (candidate.steps || []).some((entry) =>
    entry.id !== step.id && (candidate.id !== owner.id || entry.sequence > step.sequence) &&
    (entry.status === "done" || entry.actual_end_at ||
      ((entry.status === "in_progress" || entry.actual_start_at) &&
        !(step.step_kind === "preparacao" && entry.step_kind === "concretagem")))));
  return { step, affectedUnitCount: affected.length, blockedReason: blocked
    ? "Desfaça primeiro a última conclusão das peças deste grupo." : "" };
}

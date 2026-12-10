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

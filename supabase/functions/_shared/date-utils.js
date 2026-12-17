/** Datas civis e erro de validação usados pelas Edge Functions. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class PlannerError extends Error {
  constructor(message, status = 422, details = null) {
    super(message);
    this.name = "PlannerError";
    this.status = status;
    this.details = details;
  }
}

export function normalizeDate(value, fieldName = "data") {
  const date = String(value ?? "").trim();
  if (!DATE_RE.test(date)) {
    throw new PlannerError(`${fieldName} deve estar no formato YYYY-MM-DD.`);
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || toISODate(parsed) !== date) {
    throw new PlannerError(`${fieldName} não é uma data válida.`);
  }
  return date;
}

export function toISODate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(dateValue, amount) {
  const days = Number(amount);
  if (!Number.isInteger(days)) throw new PlannerError("A quantidade de dias deve ser inteira.");
  const date = new Date(`${normalizeDate(dateValue)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toISODate(date);
}

export function dateRange(startValue, endValue) {
  const start = normalizeDate(startValue, "data inicial");
  const end = normalizeDate(endValue, "data final");
  if (end < start) throw new PlannerError("A data final não pode ser anterior à data inicial.");
  const result = [];
  for (let current = start; current <= end; current = addDays(current, 1)) result.push(current);
  return result;
}

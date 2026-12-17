/** Data local no formato YYYY-MM-DD, adequada para campos de calendário. */
export function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(value, amount) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return isoDate(date);
}

export function dateDistance(start, end) {
  return Math.round((new Date(`${end}T00:00:00.000Z`) - new Date(`${start}T00:00:00.000Z`)) / 86400000);
}

export function monthBounds(value) {
  const [year, month] = value.split("-").map(Number);
  return {
    start: `${year}-${String(month).padStart(2, "0")}-01`,
    end: isoDate(new Date(Date.UTC(year, month, 0))),
  };
}

export function weekBounds(value) {
  const weekday = new Date(`${value}T00:00:00.000Z`).getUTCDay();
  const mondayOffset = (weekday + 6) % 7;
  const start = addDays(value, -mondayOffset);
  return { start, end: addDays(start, 6) };
}

export function formatDateBR(value) {
  const [year, month, day] = String(value || "").slice(0, 10).split("-");
  return day && month && year ? `${day}/${month}/${year}` : "—";
}

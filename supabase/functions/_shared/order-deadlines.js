/**
 * Previsão da obra depende de todos os seus pedidos firmes ainda na fila.
 * Orçamentos ficam de fora: só recebem previsão gravada quando entram na fila.
 */
export function workForecasts(works, orders) {
  const datesByWork = new Map();
  for (const order of orders) {
    if (order.is_active === false || !["aprovado", "em_producao", "atrasado"].includes(order.status)) continue;
    const dates = datesByWork.get(order.work_id) || [];
    dates.push(order.forecast_end_date || order.planned_end_date || null);
    datesByWork.set(order.work_id, dates);
  }
  return works.map((work) => {
    const dates = datesByWork.get(work.id) || [];
    return { ...work, forecast_end_date: dates.length && dates.every(Boolean) ? [...dates].sort().at(-1) : null };
  });
}

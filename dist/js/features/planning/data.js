/** Leitura sem regenerar o calendário; compatível com endpoints anteriores. */
export async function loadPlanningSnapshot(planningRepository,operationsRepository,{start,end}) {
 const [calendar,planning,settings]=await Promise.all([planningRepository.getCalendar(start,end),planningRepository.getPlanningData(start,end),planningRepository.getCalendarSettings()]);
 const legacy=Array.isArray(planning.works) ? null : await operationsRepository.getOperationsData();
 const fallback=new Map((legacy?.orders||[]).map(order=>[order.id,order]));
 const orders=(planning.orders||[]).map(order=>({...fallback.get(order.id),...order}));
 const known=new Set(orders.map(order=>order.id));
 if(legacy) orders.push(...(legacy.orders||[]).filter(order=>!known.has(order.id)));
 return {calendar,planning,settings,orders,works:planning.works||legacy?.works||[]};
}

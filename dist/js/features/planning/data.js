/** Leitura atual; reconstrói apenas calendário vazio de endpoint legado sem works. */
export async function loadPlanningSnapshot(planningRepository,operationsRepository,{start,end}) {
 let [calendar,planning,settings]=await Promise.all([planningRepository.getCalendar(start,end),planningRepository.getPlanningData(start,end),planningRepository.getCalendarSettings()]);
 if (!Array.isArray(planning.works) && !calendar.days?.length) {
  await planningRepository.rebuildCalendar(start,end);
  calendar = await planningRepository.getCalendar(start,end);
 }
 const legacy=Array.isArray(planning.works) ? null : await operationsRepository.getOperationsData();
 const fallback=new Map((legacy?.orders||[]).map(order=>[order.id,order]));
 const orders=(planning.orders||[]).map(order=>({...fallback.get(order.id),...order}));
 const known=new Set(orders.map(order=>order.id));
 if(legacy) orders.push(...(legacy.orders||[]).filter(order=>!known.has(order.id)));
 return {calendar,planning,settings,orders,works:planning.works||legacy?.works||[]};
}

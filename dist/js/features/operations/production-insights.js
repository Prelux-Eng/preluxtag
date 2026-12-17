import { nextProductionStep } from "../../domain/production-progress.js";
import { dateDistance, formatDateBR } from "../../core/dates.js";
import { escapeHtml } from "../../core/html.js";
export function readyProgress(order, units) {
 const ready=units.filter(unit=>unit.order_id===order.id && unit.status==="pronta").length;
 const total=(order.items||[]).reduce((sum,item)=>sum+Number(item.quantity||0),0);
 return ready+"/"+total;
}
export function deadlineBadge(order) {
 const due=order.requested_due_date, forecast=order.forecast_end_date || order.planned_end_date;
 const delay=due && forecast ? dateDistance(due,forecast) : null;
 const label=!due ? "Sem prazo solicitado" : !forecast ? "Sem previsão" : delay>0 ? "+"+delay+"d atraso" : "No prazo";
 const tone=delay===null ? "" : delay>0 ? "bad" : "good";
 return '<span class="ops-badge '+tone+'" title="Prazo: '+escapeHtml(formatDateBR(due))+' · Previsão: '+escapeHtml(formatDateBR(forecast))+'">'+label+'</span>';
}
export function matchesProductionFilter(unit, units, filter, now=new Date()) {
 if(["cancelled","scrapped"].includes(unit.status)) return false;
 if(filter==="all") return true;
 if(["pronta","done"].includes(unit.status)) return false;
 const next=nextProductionStep(unit,units);
 if(filter==="active") return unit.status==="in_progress" || next?.status==="in_progress";
 if(filter==="late") return Boolean(next?.planned_end_at && new Date(next.planned_end_at)<now);
 return true;
}
export function sharedPreparationBadge(unit,next,units) {
 if(next?.step_kind!=="preparacao" || !unit.preparation_group_key) return "";
 const count=units.filter(candidate=>candidate.order_id===unit.order_id && candidate.preparation_group_key===unit.preparation_group_key && !["cancelled","scrapped","pronta","done"].includes(candidate.status)).length;
 return count>1 ? '<span class="ops-badge shared-preparation">Preparação compartilhada · libera '+count+' peças</span>' : "";
}

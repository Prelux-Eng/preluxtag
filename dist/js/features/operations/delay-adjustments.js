import { escapeHtml } from "../../core/html.js";
import { formatDateBR } from "../../core/dates.js";
export function delayAdjustmentFields(order,today,inputField) {
 return '<div class="ops-form-grid">'+inputField("delayOccurredOn","Data do ajuste",today,"date",{required:true})+inputField("delayForecast","Nova previsão",order.forecast_end_date || "","date",{required:true})+inputField("delayReason","Motivo","","text",{required:true,maxLength:500})+inputField("delayRecordedBy","Responsável","","text",{optional:true,maxLength:180})+'</div>';
}
export function delayAdjustmentHistory(adjustments) {
 const rows=adjustments.map(item=>'<tr><td>'+formatDateBR(item.occurred_on)+'</td><td>'+escapeHtml(item.reason)+'</td><td>'+formatDateBR(item.previous_forecast_end)+' → '+formatDateBR(item.adjusted_forecast_end)+'<span class="muted">'+(item.impact_days>0?'+':'')+Number(item.impact_days)+' dias</span></td><td>'+escapeHtml(item.recorded_by||"Não informado")+'</td></tr>').join("");
 return '<section class="order-section"><h4>Ajustes de prazo</h4>'+(rows?'<div class="table-wrap"><table class="operations-table"><thead><tr><th>Data</th><th>Motivo</th><th>Previsão</th><th>Responsável</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="order-empty">Nenhum ajuste registrado.</p>')+'</section>';
}

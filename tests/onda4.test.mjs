import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPlanningSnapshot} from '../dist/js/features/planning/data.js';
import {deadlineBadge} from '../dist/js/features/operations/production-insights.js';
import {renderOrderPlanning} from '../dist/js/features/operations/order-planning.js';
import {readAllPages} from '../supabase/functions/_shared/calendar-production.js';

test('paginação continua além de cem mil registros e propaga falhas',async()=>{
 const rows=await readAllPages(()=>({range:async(start)=>({data:Array.from({length:Math.min(1000,100001-start)},(_,i)=>({id:start+i}))})}));
 assert.equal(rows.length,100001);assert.equal(rows.at(-1).id,100000);
 const error=new Error('falha na página');
 await assert.rejects(readAllPages(()=>({range:async(start)=>start ? {error} : {data:Array(1000).fill({})}})),/falha na página/);
});

test('legado sem dias reconstrói antes de reler calendário', async()=>{
 const calls=[];
 const repo={getCalendar:async()=>{calls.push('get');return {days:calls.includes('rebuild')?[{date:'2026-01-01'}]:[]};},getPlanningData:async()=>({orders:[]}),getCalendarSettings:async()=>({}),rebuildCalendar:async(start,end)=>{assert.equal(start,'2026-01-01');assert.equal(end,start);calls.push('rebuild');}};
 const result=await loadPlanningSnapshot(repo,{getOperationsData:async()=>({works:[]})},{start:'2026-01-01',end:'2026-01-01'});
 assert.deepEqual(calls,['get','rebuild','get']);assert.equal(result.calendar.days.length,1);
});
test('selo inicial usa planejado e prioriza previsão ajustada',()=>{
 const order={requested_due_date:'2026-01-10',planned_end_date:'2026-01-12'};
 assert.match(deadlineBadge(order),/\+2d atraso/);
 assert.match(deadlineBadge({...order,forecast_end_date:'2026-01-09'}),/No prazo/);
});
test('ajuste de prazo só aparece em pedido aberto com etapas',()=>{
 const opts={localDateKey:x=>x.slice(0,10),productionStepLabels:{cura:'Cura'},stepLabel:x=>x,statusLabel:x=>x,badge:x=>x,timeZone:'UTC',adjustments:[]};
 const units=[{id:'u',steps:[{step_kind:'cura',status:'planned',planned_start_at:'2026-01-01T12:00:00Z'}]}];
 for(const status of ['concluido','entregue','cancelado'])assert.doesNotMatch(renderOrderPlanning({id:'o',status},units,opts),/data-adjust-deadline/);
 assert.doesNotMatch(renderOrderPlanning({id:'o',status:'aprovado'},[],opts),/data-adjust-deadline/);
 assert.match(renderOrderPlanning({id:'o',status:'aprovado'},units,opts),/data-adjust-deadline/);
});

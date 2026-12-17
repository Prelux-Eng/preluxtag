import test from 'node:test';
import assert from 'node:assert/strict';
import {capacityHeat} from '../dist/js/features/planning/capacity.js';
import {loadPlanningSnapshot} from '../dist/js/features/planning/data.js';
import {renderGanttView} from '../dist/js/features/planning/gantt.js';
import {calendarProductionEvents} from '../dist/js/features/planning/scenario-calendar.js';
import {readyProgress,deadlineBadge,matchesProductionFilter,sharedPreparationBadge} from '../dist/js/features/operations/production-insights.js';
import {delayAdjustmentHistory} from '../dist/js/features/operations/delay-adjustments.js';
import {readCalendar} from '../supabase/functions/_shared/calendar-read.js';
import {saveOrderDelayAdjustment} from '../supabase/functions/_shared/delay-adjustment-service.js';

const unit={id:'u',order_id:'o',order_item_id:'i',status:'planned',preparation_group_key:'g',planned_cast_date:'2026-01-12',production_minutes_snapshot:120};
test('heatmap distingue 75%, 100%, excesso e produção em dia parado',()=>{
 assert.equal(capacityHeat({occupied:359,available:480}),'');
 assert.equal(capacityHeat({occupied:360,available:480}),'capacity-high');
 assert.equal(capacityHeat({occupied:480,available:480}),'capacity-high');
 assert.equal(capacityHeat({occupied:481,available:480}),'capacity-over');
 assert.equal(capacityHeat({occupied:1,available:0}),'capacity-over');
});
test('Gantt agrega unidades por item e fase preservando separação entre previsão e reserva',()=>{
 const units=[unit,{...unit,id:'u2'}, {...unit,id:'quote',forecast_kind:'quote'}];
 const view=renderGanttView({start:'2026-01-12',end:'2026-01-12',displayUnits:()=>units,activeCalendarOrders:()=>[],activeCalendarWorks:()=>[],spanOverlaps:()=>false,spanContains:()=>false,getDay:()=>({is_working:true}),capacityStats:()=>({occupied:360,available:480}),dailyCapacityTitle:()=>'',phaseEventLabel:event=>event.kind+' ×'+event.quantity,forecastClass:u=>u.forecast_kind?'quote-forecast':''});
 assert.equal((view.html.match(/class="gantt-work /g)||[]).length,2);
 assert.match(view.html,/casting ×2/);assert.match(view.html,/capacity-high/);assert.match(view.html,/quote-forecast/);
 const events=calendarProductionEvents(units,'2026-01-12',true);
 assert.equal(events[0].value.production_minutes_snapshot,240);assert.equal(unit.production_minutes_snapshot,120);
});
test('leituras repetidas usam planning.works sem bootstrap nem rebuild',async()=>{
 let operations=0;
 const repo={getCalendar:async()=>({days:[]}),getPlanningData:async()=>({works:[],orders:[{id:'o',items:[{quantity:2}]}]}),getCalendarSettings:async()=>({}),rebuildCalendar:()=>{throw Error('Não deve gravar');}};
 const ops={getOperationsData:async()=>{operations++;return {works:[{id:'w'}]};}};
 for(let i=0;i<2;i++){const result=await loadPlanningSnapshot(repo,ops,{start:'2026-01-01',end:'2026-01-31'});assert.equal(result.orders[0].items[0].quantity,2);assert.deepEqual(result.works,[]);}
 assert.equal(operations,0);
 repo.getPlanningData=async()=>({orders:[{id:'o'}]});
 repo.getCalendar=async()=>({days:[{date:'2026-01-01'}]});
 assert.deepEqual((await loadPlanningSnapshot(repo,ops,{})).works,[{id:'w'}]);assert.equal(operations,1);
});
test('calendário sem dias persistidos reflete imediatamente regra semanal e exceção',async()=>{
 const tables={calendar_settings:[{default_capacity_minutes:600}],calendar_working_rules:[],calendar_exceptions:[{id:'x',start_date:'2026-01-06',end_date:'2026-01-06',is_working:false,capacity_minutes:0,is_active:true}],v_capacity_daily:[]};
 const db={from(name){assert.notEqual(name,'calendar_days');const q={select(){return this},eq(){return this},lte(){return this},gte(){return this},order(){return this},maybeSingle(){return Promise.resolve({data:tables[name][0]})},then(resolve,reject){return Promise.resolve({data:tables[name]}).then(resolve,reject)}};return q;}};
 const result=await readCalendar(db,'org','2026-01-05','2026-01-07');
 assert.equal(result.days.length,3);assert.equal(result.days[0].capacity_minutes,600);assert.equal(result.days[1].capacity_minutes,0);assert.equal(result.capacity[2].capacity_minutes,600);
});
test('indicadores comparam datas civis e contam somente peças prontas',()=>{
 const order={id:'o',items:[{quantity:3}],requested_due_date:'2026-01-10',forecast_end_date:'2026-01-12'};
 assert.equal(readyProgress(order,[unit,{...unit,status:'pronta'},{...unit,status:'cancelled'}]),'1/3');
 assert.match(deadlineBadge(order),/\+2d atraso/);assert.match(deadlineBadge({...order,forecast_end_date:'2026-01-09'}),/No prazo/);
 assert.match(deadlineBadge({...order,forecast_end_date:null}),/Sem previsão/);
});
test('filtros e preparação compartilhada respeitam grupo do pedido e terminais',()=>{
 const prep={...unit,steps:[{id:'prep',step_kind:'preparacao',status:'in_progress',planned_end_at:'2026-01-10T10:00:00Z'}]};
 const waiting={...unit,id:'u2',steps:[{id:'cast',step_kind:'concretagem',status:'planned'}]};
 const units=[prep,waiting,{...unit,id:'excluded',status:'cancelled'},{...unit,id:'other',order_id:'another'}];
 assert.equal(matchesProductionFilter(waiting,units,'active'),true);
 assert.equal(matchesProductionFilter(waiting,units,'late',new Date('2026-01-11')),true);
 assert.equal(matchesProductionFilter({...prep,status:'pronta'},units,'late'),false);
 assert.match(sharedPreparationBadge(prep,prep.steps[0],units),/libera 2 peças/);
});
test('histórico de prazo escapa o motivo e mostra datas anteriores e novas',()=>{
 const html=delayAdjustmentHistory([{reason:'<script>',occurred_on:'2026-01-10',previous_forecast_end:'2026-01-11',adjusted_forecast_end:'2026-01-13',impact_days:2}]);
 assert.match(html,/&lt;script&gt;/);assert.match(html,/11\/01\/2026 → 13\/01\/2026/);
});
test('ajuste usa RPC existente e atualiza somente forecast do pedido; falha posterior não incentiva duplicação',async()=>{
 const writes=[];let calls=0;let fail=false;
 const db={async rpc(name,args){assert.equal(name,'save_delay_adjustment');calls++;return {data:{id:'adjustment'}}},from(name){return {select(){assert.equal(name,'production_orders');return this},eq(){return this},neq(){return this},order(){return this},limit(){return this},maybeSingle(){return Promise.resolve({data:{forecast_end_date:'2026-01-22'}})},update(values){writes.push(values);return this},then(resolve,reject){return Promise.resolve({error:fail?{message:'offline'}:null}).then(resolve,reject)}}}};
 const record={orderId:'o',reason:'Chuva',occurredOn:'2026-01-10',adjustedForecastEndDate:'2026-01-22'};
 assert.equal((await saveOrderDelayAdjustment(db,'org',record)).warning,null);
 assert.deepEqual(writes,[{forecast_end_date:'2026-01-22'}]);
 fail=true;const result=await saveOrderDelayAdjustment(db,'org',record);assert.match(result.warning,/Ajuste registrado/);assert.equal(calls,2);
});


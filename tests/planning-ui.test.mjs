import assert from 'node:assert/strict';
import {initializePlanning} from '../dist/js/features/planning/index.js';
import test from 'node:test';

test('Planejamento lê reservas sem simular, troca períodos e recupera erros sem bloquear PDF', async (t) => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  });
  const elements=new Map();
  class Element {
    constructor(id){this.id=id;this.value='';this.hidden=id.endsWith('Modal');this.dataset={};this.innerHTML='';this.textContent='';this.events=new Map();this.classList={add(){},remove(){},toggle(){}};}
    addEventListener(name,fn){this.events.set(name,fn)}
    contains(){return false} querySelectorAll(){return []} setAttribute(){} scrollIntoView(){}
  }
  const get=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id)};
  const listeners=new Map();
  globalThis.document={getElementById:get,querySelectorAll:()=>[],addEventListener(){},activeElement:null,visibilityState:'visible',body:{classList:{add(){},remove(){}}},title:'PRELUX'};
  globalThis.window={PRELUX_CONFIG:{supabaseUrl:'mock',supabaseAnonKey:'mock'},addEventListener:(n,f)=>listeners.set(n,f),setInterval(){},setTimeout:()=>0,removeEventListener(){}};
  let simulations=0;let navigation='';
  const order={id:'A',order_number:'PED-TEST-1234',status:'aprovado',items:[{quantity:1}],planned_end_date:'2026-12-24'};
  const planningRepository={rebuildCalendar:async()=>{},getCalendar:async()=>({days:[{date:'2026-12-16',is_working:true,capacity_minutes:480}],exceptions:[]}),getPlanningData:async()=>({orders:[order],productionOrders:[{order_id:'A',status:'planned',piece_name:'Pilar',planned_cast_date:'2026-12-16',production_minutes_snapshot:120}],startedOrderIds:[]}),getCalendarSettings:async()=>({}),simulateProduction:async()=>{simulations++;throw Error('Unexpected automatic simulation')}};
  initializePlanning({planningRepository,operationsRepository:{getOperationsData:async()=>({orders:[order]})},navigate:n=>navigation=n});
  get('planningAnchor').value='2026-12-16';
  await listeners.get('prelux:planning:open')();
  assert.equal(simulations,0);assert.match(get('planningCalendarState').innerHTML,/Pilar/);assert.doesNotMatch(get('planningCalendarState').innerHTML,/Carregando/);
  get('planningNextPeriod').events.get('click')();await new Promise(r=>setTimeout(r,0));assert.equal(get('planningAnchor').value,'2027-01-01');
  get('planningPrevious').events.get('click')();await new Promise(r=>setTimeout(r,0));assert.equal(get('planningAnchor').value,'2026-12-01');
  get('planningNextBtn').events.get('click')();assert.equal(navigation,'etiquetas');assert.equal(simulations,0);
  let printed = 0;
  window.print = () => printed++;
  planningRepository.getPlanningPeriods = async () => ({ periods: [{ order_id: 'A', planned_start_date: '2026-12-16', forecast_end_date: '2026-12-24', complete: true }] });
  await get('planningSimulateBtn').events.get('click')();
  assert.match(get('planningScenarioResult').innerHTML, /Unexpected automatic simulation/);
  await get('planningPdfBtn').events.get('click')();
  assert.equal(printed, 1, 'Erro de simulação não pode bloquear PDF confirmado');
  const workingCalendar = planningRepository.getCalendar;
  planningRepository.getCalendar = async () => { throw Error('Falha temporária de leitura'); };
  await listeners.get('prelux:planning:open')();
  assert.match(get('planningScenarioResult').innerHTML, /Falha temporária/);
  planningRepository.getCalendar = workingCalendar;
  await listeners.get('prelux:planning:open')();
  assert.doesNotMatch(get('planningScenarioResult').innerHTML, /Falha temporária/);
});

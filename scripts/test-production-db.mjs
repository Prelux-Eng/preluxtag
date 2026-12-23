import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/[\\/]$/, '');
const {simulateProject}=await import(pathToFileURL(root+'/supabase/functions/_shared/project-domain.js'));
const {buildCalendarDays}=await import(pathToFileURL(root+'/supabase/functions/_shared/calendar.js'));
const {buildDailyProductionSteps}=await import(pathToFileURL(root+'/supabase/functions/_shared/production-phases.js'));
const {planCalendarShifts}=await import(pathToFileURL(root+'/supabase/functions/_shared/calendar-shift.js'));
const db=new PGlite();
const org='11111111-1111-4111-8111-111111111111',client='22222222-2222-4222-8222-222222222222';
const item='33333333-3333-4333-8333-333333333333',piece='44444444-4444-4444-8444-444444444444';
try {
await db.exec(`create role anon;create role authenticated;create role service_role;create schema extensions;
create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$ select substring(decode(replace(gen_random_uuid()::text,'-',''),'hex') from 1 for n) $$;`);
await db.exec(fs.readFileSync(root+'/tests/fixtures/prelux-schema-before-020.sql','utf8'));
await db.exec(fs.readFileSync(root+'/tests/fixtures/prelux-schema-indexes.sql','utf8'));
const relations=fs.readFileSync(root+'/tests/fixtures/prelux-schema-relations.sql','utf8').split(/(?=create view public\.)/);
await db.exec(relations.shift());
const views=new Map(relations.map(sql=>[sql.match(/^create view public\.(\w+)/)[1],sql]));
const createdViews=new Set();
const createView=async name=>{if(createdViews.has(name))return;const sql=views.get(name);for(const dependency of views.keys())if(dependency!==name&&new RegExp('\\b'+dependency+'\\b').test(sql))await createView(dependency);await db.exec(sql);createdViews.add(name);};
for(const name of views.keys())await createView(name);
await db.exec(fs.readFileSync(root+'/database/020_piece_capacity_planning.sql','utf8'));
await db.exec('alter table production_order_steps rename constraint production_order_steps_check2 to actual_pair_with_other_name');
await db.exec(fs.readFileSync(root+'/database/021_auto_start_casting.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/022_harden_casting_and_production_history.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/023_review_fixes_locks_and_revision.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/024_reopen_production_step.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/025_harden_step_timing.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/026_ready_mold_preparation.sql','utf8'));
await db.exec(fs.readFileSync(root+'/database/027_calendar_activity_shifts.sql','utf8'));
const labelsMigration=fs.readFileSync(root+'/database/028_labels_from_approval.sql','utf8');
await db.exec(labelsMigration);
await db.query(`insert into organizations(id,name,slug,timezone) values($1,'Teste','teste','America/Sao_Paulo');`,[org]);
await db.query(`insert into clients(id,organization_id,name) values($1,$2,'Empresa Teste')`,[client,org]);
await db.query(`insert into engineering_parameter_versions(organization_id,version_number,preparation_workdays,casting_workdays,curing_calendar_days,finishing_workdays,max_castings_per_workday,maximum_order_calendar_days,casting_start_time,concrete_density_kg_m3) values($1,1,5,1,2,1,4,90,'08:00',2500)`,[org]);
await db.query(`insert into calculation_constants(organization_id,constant_key,numeric_value,unit) values($1,'casting_duration_minutes',120,'min'),($1,'casting_start_hour',8,'h')`,[org]);
await db.query(`insert into calendar_settings(organization_id,default_capacity_minutes) values($1,480)`,[org]);
const numbers=(await db.query('select generate_order_number($1) as number from generate_series(1,200)',[org])).rows.map(r=>r.number);
assert.ok(numbers.every(n=>/^\d{10}$/.test(n)));assert.equal(new Set(numbers).size,200);
const header=(await db.query(`select create_order_header($1,$2::jsonb) as result`,[org,JSON.stringify({orderId:crypto.randomUUID(),clientName:'Empresa Teste',startDate:'2026-01-05'})])).rows[0].result;
const orderId=header.orderId ?? header.id;assert.ok(orderId);assert.match(header.orderNumber,/^\d{10}$/);
await db.query(`select add_order_piece_item($1,$2::jsonb)`,[org,JSON.stringify({orderId,itemId:item,pieceId:piece,sequence:1,item:{quantity:5},piece:{code:'0000001',name:'Pilar 40x40',pieceKind:'pilar',dimensionXcm:40,dimensionYcm:100,dimensionZcm:40,moldCatalogs:{}},plans:[],planningCalendarDays:[]})]);
const days=buildCalendarDays({startDate:'2026-01-05',endDate:'2026-04-30',settings:{default_capacity_minutes:480}});
const scenario=simulateProject({calendarDays:days,orders:[{id:orderId,status:'orcamento',startDate:'2026-01-05',items:[{id:item,pieceTypeId:piece,pieceKind:'pilar',quantity:5,dimensionXcm:40,dimensionYcm:100,dimensionZcm:40,productionMinutesSnapshot:120}]}]});
for(const unit of scenario.orders[0].units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,calendarDays:days,productionMinutes:120}),{plannedEndDate:unit.finishDate,cureStartDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+86400000).toISOString().slice(0,10),cureEndDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+unit.curingDays*86400000).toISOString().slice(0,10)});
const plan=scenario.orders[0];
const revision=(await db.query('select revision from factory_plan_revisions where organization_id=$1',[org])).rows[0].revision;
const result=(await db.query(`select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb) as result`,[org,revision,[orderId],JSON.stringify([{orderId,plan:{effectiveStartDate:plan.units[0].castDate,plannedEndDate:plan.plannedEndDate,forecastEndDate:plan.forecastEndDate,units:plan.units}}]),JSON.stringify(days)])).rows[0].result;
assert.equal(result.scheduledUnitCount,5);
assert.equal((await db.query("select count(*)::int as n from production_orders where planned_cure_start_date=planned_cast_date+1 and planned_cure_end_date=planned_cast_date+curing_days")).rows[0].n,5);
assert.equal((await db.query('select count(*)::int as n from allocations')).rows[0].n,0);
assert.equal((await db.query("select count(*)::int as n from production_order_steps where step_kind='preparacao'")).rows[0].n,1);
assert.equal((await db.query('select sum(planned_minutes)::int as n from production_schedules')).rows[0].n,600);
// 028: a aprovação já grava uma etiqueta por unidade, com o id da unidade e a versão 1.
assert.deepEqual((await db.query("select count(*)::int as n,count(*) filter (where l.version_number=1 and l.production_order_id=po.id)::int as same from production_labels l join production_orders po on po.order_item_id=l.order_item_id and po.unit_sequence=l.unit_sequence where l.order_id=$1",[orderId])).rows[0],{n:5,same:5});
console.log('PASS: números aleatórios, cadastro sem formas e confirmação transacional de 5 peças com uma preparação, sem alocações; a aprovação gera as 5 etiquetas.');
// 023: reconstruir o calendário sem mudança real não altera a revisão do Planejamento.
const currentRevision=async()=>(await db.query('select revision from factory_plan_revisions where organization_id=$1',[org])).rows[0].revision;
const revisionBeforeRebuild=await currentRevision();
assert.ok((await db.query('select count(*)::int as n from calendar_days where organization_id=$1',[org])).rows[0].n>0);
await db.query('update calendar_days set generated_at=now() where organization_id=$1',[org]);
assert.equal(await currentRevision(),revisionBeforeRebuild);
await db.exec('begin');
await db.query("update calendar_days set note='Mudança real' where organization_id=$1 and date=(select min(date) from calendar_days where organization_id=$1)",[org]);
assert.ok(await currentRevision()>revisionBeforeRebuild);
await db.exec('rollback');
// 023: a etapa segue o horário da versão de Engenharia (08:00), não a constante antiga.
await db.exec('begin');
await db.query("update calculation_constants set numeric_value=9 where organization_id=$1 and constant_key='casting_start_hour'",[org]);
// A preparação confere o início do turno com rigor. Reativá-la força a validação completa:
// com a constante em 9 h, só passa porque o horário vem da Engenharia (08:00).
const preparationStep=(await db.query("select id from production_order_steps where step_kind='preparacao' limit 1")).rows[0].id;
await db.query("update production_order_steps set status='cancelled' where id=$1",[preparationStep]);
await db.query("update production_order_steps set status='planned' where id=$1",[preparationStep]);
await assert.rejects(()=>db.query("update production_order_steps set planned_start_at=planned_start_at+interval '1 hour' where id=$1",[preparationStep]),/início do turno/);
await db.exec('rollback');
console.log('PASS: calendário reconstruído sem mudança não incrementa a revisão; etapas validam pelo horário da Engenharia.');
// 025: as constantes antigas não abrem exceção; cada etapa fica presa ao dia, ao horário e à duração da unidade.
const rejectsInTransaction=async(setup,sql,params,pattern)=>{
  await db.exec('begin');
  try{for(const statement of setup)await db.query(statement,[org]);await assert.rejects(()=>db.query(sql,params),pattern);}
  finally{await db.exec('rollback');}
};
const castingUnit=(await db.query("select production_order_id from production_order_steps where step_kind='concretagem' order by planned_start_at limit 1")).rows[0].production_order_id;
const unitStep=async kind=>(await db.query('select id from production_order_steps where production_order_id=$1 and step_kind=$2',[castingUnit,kind])).rows[0].id;
const [castingId,curingId,finishingId]=[await unitStep('concretagem'),await unitStep('cura'),await unitStep('acabamento')];
const moveStep=interval=>`update production_order_steps set planned_start_at=planned_start_at+interval '${interval}',planned_end_at=planned_end_at+interval '${interval}' where id=$1`;
// Antes aceitas em qualquer dia e horário porque 120 min coincidia com casting_duration_minutes.
await rejectsInTransaction([],moveStep('-1 hour'),[castingId],/início do turno do dia previsto/);
await rejectsInTransaction([],moveStep('7 days'),[castingId],/início do turno do dia previsto/);
await rejectsInTransaction([],"update production_order_steps set duration_minutes=480,planned_end_at=planned_start_at+interval '480 minutes' where id=$1",[castingId],/minutos registrados na unidade/);
// Antes aceita a qualquer momento porque 47 h coincidia com curing_duration_hours.
await rejectsInTransaction(["insert into calculation_constants(organization_id,constant_key,numeric_value,unit) values($1,'curing_duration_hours',47,'h')"],
  "update production_order_steps set planned_start_at=planned_start_at+interval '3 hours',duration_minutes=2820,planned_end_at=planned_start_at+interval '3 hours'+interval '2820 minutes' where id=$1",[curingId],/dias corridos registrados/);
await rejectsInTransaction([],moveStep('3 hours'),[curingId],/assim que a concretagem terminar/);
// Acabamento em turno útil, mas fora do dia previsto da unidade.
await rejectsInTransaction([],moveStep('7 days'),[finishingId],/dia previsto para a unidade/);
console.log('PASS: concretagem, cura e acabamento só aceitam o dia, o horário e a duração da unidade, mesmo com as constantes antigas.');
// Uma unidade legada sem preparação e um grupo incompleto não podem fabricar início real.
await db.exec('begin');
const legacyUnit=(await db.query("select id from production_orders order by unit_sequence limit 1")).rows[0].id;
await db.query("delete from production_order_steps where production_order_id=$1 and step_kind='preparacao'",[legacyUnit]);
await db.query('update production_orders set preparation_group_key=null where id=$1',[legacyUnit]);
await db.query('select start_ready_casting($1,$2)',[org,orderId]);
assert.ok((await db.query("select status,actual_start_at from production_order_steps where production_order_id=$1 and step_kind='concretagem'",[legacyUnit])).rows.every(step=>step.status==='planned'&&!step.actual_start_at));
const upgrade=fs.readFileSync(root+'/database/021_auto_start_casting.sql','utf8');
await db.exec(upgrade.slice(upgrade.lastIndexOf('do $$'),upgrade.lastIndexOf('commit;')));
assert.equal((await db.query("select count(*)::int as n from production_order_steps where step_kind='concretagem' and status='in_progress'")).rows[0].n,0);
await db.query("update production_orders set preparation_group_key='grupo-sem-preparacao' where id=$1",[legacyUnit]);
await db.query('select start_ready_casting($1,$2)',[org,orderId]);
assert.equal((await db.query("select count(*)::int as n from production_order_steps where step_kind='concretagem' and status='in_progress'")).rows[0].n,0);
await db.exec('rollback');
console.log('PASS: legado sem preparação e grupo sem preparação não iniciam, inclusive no preenchimento da migration; restrição aceita nome diferente.');
await db.query(`select save_piece_type($1,$2::jsonb,'{}'::jsonb)`,[org,JSON.stringify({code:'0000002',name:'Viga livre',pieceKind:'viga',dimensionXcm:37,dimensionYcm:100,dimensionZcm:43,productionMinutesPerUnit:120})]);
await db.exec(`select nextval('prelux_piece_number_seq') from generate_series(1,10)`);
await db.query(`select save_channel_piece($1,$2::jsonb,null,1)`,[org,JSON.stringify({channelGeometry:{profile:'u_retangular',lengthCm:100,outerTopWidthCm:40,outerHeightCm:30,innerTopWidthCm:30,innerHeightCm:25}})]);
console.log('PASS: cadastro de viga com medidas fora do catálogo e calha sem forma.');
const preparation=(await db.query("select id from production_order_steps where step_kind='preparacao'")).rows[0].id;
const casting=(await db.query("select id,production_order_id from production_order_steps where step_kind='concretagem' and production_order_id=(select production_order_id from production_order_steps where step_kind='preparacao' limit 1)")).rows[0];
await assert.rejects(()=>db.query('select complete_production_step($1,$2)',[org,casting.id]),/preparação compartilhada/);
await db.query('select complete_production_step($1,$2)',[org,preparation]);
const started=(await db.query("select status,actual_start_at,actual_end_at from production_order_steps where step_kind='concretagem'")).rows;
assert.equal(started.length,5);
assert.ok(started.every(step=>step.status==='in_progress' && step.actual_start_at && !step.actual_end_at));
await db.query('select complete_production_step($1,$2)',[org,preparation]);
assert.deepEqual((await db.query("select actual_start_at from production_order_steps where step_kind='concretagem'")).rows.map(row=>row.actual_start_at),started.map(row=>row.actual_start_at));
console.log('PASS: ao concluir a preparação, 5 concretagens iniciam com horário real; repetir a ação conserva o início e não conclui a concretagem.');
const getStep=async id=>(await db.query('select * from production_order_steps where id=$1',[id])).rows[0];
const reopen=async(id,overrides={})=>db.query('select reopen_production_step($1,$2,$3,$4,$5) as result',[
  overrides.orgId||org,id,overrides.expectedEndAt===undefined?(await getStep(id)).actual_end_at:overrides.expectedEndAt,
  overrides.reason===undefined?'Confirmação feita por engano':overrides.reason,
  overrides.responsible===undefined?'Operador de teste':overrides.responsible,
]);
const signature='public.reopen_production_step(uuid,uuid,timestamp with time zone,text,text)';
for(const role of ['anon','authenticated'])assert.equal((await db.query('select has_function_privilege($1,$2,\'execute\') as allowed',[role,signature])).rows[0].allowed,false);
assert.equal((await db.query('select has_function_privilege(\'service_role\',$1,\'execute\') as allowed',[signature])).rows[0].allowed,true);
await assert.rejects(()=>reopen(preparation,{reason:' '}),/Informe o responsável/);
await assert.rejects(()=>reopen(preparation,{responsible:' '}),/Informe o responsável/);
await assert.rejects(()=>reopen(preparation,{orgId:crypto.randomUUID()}),/não encontrada/);
await assert.rejects(()=>reopen(preparation,{expectedEndAt:'2020-01-01T00:00:00Z'}),/conclusão desta etapa mudou/);
const prepBefore=await getStep(preparation);
const sharedReturn=(await reopen(preparation)).rows[0].result;
assert.equal(sharedReturn.affectedUnitCount,5);
assert.equal((await getStep(preparation)).status,'planned');
assert.equal((await getStep(preparation)).actual_start_at,null);
assert.ok((await db.query("select * from production_order_steps where step_kind='concretagem'")).rows.every(step=>step.status==='planned'&&!step.actual_start_at&&!step.actual_end_at));
await assert.rejects(()=>reopen(preparation,{expectedEndAt:prepBefore.actual_end_at}),/conclusão desta etapa mudou/);
await assert.rejects(()=>db.query('select complete_production_step($1,$2)',[org,casting.id]),/preparação compartilhada/);
const reversalAudit=(await db.query("select actor_label,payload from audit_logs where action='completion_reverted' order by created_at desc limit 1")).rows[0];
assert.equal(reversalAudit.actor_label,'Operador de teste');assert.equal(reversalAudit.payload.reason,'Confirmação feita por engano');
assert.equal(reversalAudit.payload.before.units.length,5);assert.equal(reversalAudit.payload.after.units.length,5);
assert.ok(reversalAudit.payload.before.steps.some(step=>step.id===preparation&&step.status==='done'));
assert.ok(reversalAudit.payload.after.steps.some(step=>step.id===preparation&&step.status==='planned'));
await db.query('select complete_production_step($1,$2)',[org,preparation]);
assert.equal((await db.query("select count(*)::int as n from production_order_steps where step_kind='concretagem' and status='in_progress'")).rows[0].n,5);
console.log('PASS: retorno compartilhado de 5 peças, início preservado, auditoria, motivo/responsável obrigatórios, isolamento, privilégio mínimo e rejeição de conclusão desatualizada.');
await db.query('select complete_production_step($1,$2)',[org,casting.id]);
await assert.rejects(()=>reopen(preparation),/etapa posterior/);
const castBefore=await getStep(casting.id);
await reopen(casting.id);
assert.deepEqual((await getStep(casting.id)).actual_start_at,castBefore.actual_start_at);
assert.equal((await getStep(casting.id)).actual_end_at,null);
assert.equal((await getStep(casting.id)).status,'in_progress');
await db.query('select complete_production_step($1,$2)',[org,casting.id]);
await db.query('select withdraw_production_unit($1,$2)',[org,casting.production_order_id]);
assert.equal((await db.query('select count(*)::int as n from production_capacity_events')).rows[0].n,1);
const withdrawal=(await db.query("select payload from audit_logs where entity_id=$1 and action='withdraw'",[casting.production_order_id])).rows[0].payload;
assert.ok(withdrawal.before.steps.some(step=>step.step_kind==='preparacao'));
const transfer=(await db.query("select payload from audit_logs where action='shared_preparation_transferred'")).rows[0].payload;
assert.equal(transfer.fromUnitId,casting.production_order_id);
assert.notEqual(transfer.toUnitId,casting.production_order_id);
assert.ok(transfer.targetStepsBefore.length>0);
console.log('PASS: auditoria conserva preparação no estado anterior e registra destino e sequências antes da transferência.');
const remaining=(await db.query("select s.id from production_order_steps s join production_orders po on po.id=s.production_order_id where po.status<>'cancelled' order by po.unit_sequence,s.sequence")).rows;
for(const step of remaining) await db.query('select complete_production_step($1,$2)',[org,step.id]);
assert.equal((await db.query('select status from orders where id=$1',[orderId])).rows[0].status,'concluido');
// A etiqueta da peça retirada fica no banco, sem peça ativa na mesma posição.
const liveLabelCount=async()=>(await db.query("select count(*)::int as n from production_labels l where l.order_id=$1 and exists (select 1 from production_orders po where po.order_item_id=l.order_item_id and po.unit_sequence=l.unit_sequence and po.status not in ('cancelled','scrapped'))",[orderId])).rows[0].n;
assert.equal((await db.query('select count(*)::int as n from production_labels where order_id=$1',[orderId])).rows[0].n,5);
assert.equal(await liveLabelCount(),4);
console.log('PASS: preparação bloqueia concretagem do grupo; retirada preserva carga e anula a etiqueta da peça retirada; as 4 restantes seguem até a conclusão.');
const readyUnit=(await db.query("select * from production_orders where status='pronta' order by unit_sequence limit 1")).rows[0];
const unitSteps=(await db.query('select * from production_order_steps where production_order_id=$1 order by sequence',[readyUnit.id])).rows;
const stepByKind=kind=>unitSteps.find(step=>step.step_kind===kind);
const finish=stepByKind('acabamento'),cure=stepByKind('cura'),cast=stepByKind('concretagem');
const labelsBefore=(await db.query('select * from production_labels order by production_order_id')).rows;
const versionsBefore=(await db.query('select * from production_label_versions order by production_order_id,version_number')).rows;
await assert.rejects(()=>reopen(cure.id),/etapa posterior/);
await db.query("update orders set status='entregue' where id=$1",[orderId]);
await assert.rejects(()=>reopen(finish.id),/Pedido entregue/);
await db.query("update orders set status='cancelado' where id=$1",[orderId]);
await assert.rejects(()=>reopen(finish.id),/Pedido entregue/);
await db.query("update orders set status='concluido' where id=$1",[orderId]);
await db.query("insert into stock_reservations(organization_id,order_id,order_item_id,piece_type_id,quantity) values($1,$2,$3,$4,1)",[org,orderId,item,piece]);
await assert.rejects(()=>reopen(finish.id),/reserva de estoque/);
await db.query("update stock_reservations set status='released' where order_item_id=$1",[item]);
// Histórico de impressão continua íntegro após reabrir o pedido.
const label=labelsBefore.find(entry=>entry.order_item_id===readyUnit.order_item_id&&entry.unit_sequence===readyUnit.unit_sequence);
const printInput=JSON.stringify([{productionOrderId:label.production_order_id,versionNumber:label.version_number}]);
await db.query('select record_production_label_prints($1,$2::jsonb,$3,$4)',[org,printInput,crypto.randomUUID(),'Impressor teste']);
const printCount=(await db.query('select count(*)::int as n from production_label_print_events')).rows[0].n;
const revisionBeforeReturn=await currentRevision();
await reopen(finish.id);
assert.ok(await currentRevision()>revisionBeforeReturn);
assert.equal((await db.query('select status from production_orders where id=$1',[readyUnit.id])).rows[0].status,'in_progress');
assert.equal((await db.query('select status from orders where id=$1',[orderId])).rows[0].status,'em_producao');
assert.deepEqual((await db.query('select * from production_labels order by production_order_id')).rows,labelsBefore);
// 028: pedido reaberto continua imprimindo as etiquetas.
await db.query('select record_production_label_prints($1,$2::jsonb,$3,$4)',[org,printInput,crypto.randomUUID(),'Impressor teste']);
await reopen(cure.id);
assert.equal((await getStep(cure.id)).status,'planned');
await reopen(cast.id);
assert.equal((await getStep(cast.id)).status,'in_progress');
assert.equal((await db.query('select count(*)::int as n from production_capacity_events where source_unit_id=$1',[readyUnit.id])).rows[0].n,0);
await db.query('select complete_production_step($1,$2)',[org,cast.id]);
await db.query('select complete_production_step($1,$2)',[org,cure.id]);
await db.query('select complete_production_step($1,$2)',[org,finish.id]);
assert.equal((await db.query('select status from orders where id=$1',[orderId])).rows[0].status,'concluido');
assert.deepEqual((await db.query('select * from production_label_versions order by production_order_id,version_number')).rows,versionsBefore);
assert.equal((await db.query('select count(*)::int as n from production_label_print_events')).rows[0].n,printCount+1);
// Etapas legadas opcionais também aceitam a última correção, sem pular a sequência.
await reopen(finish.id);
await db.query("insert into production_order_steps(organization_id,production_order_id,step_kind,sequence,status) values($1,$2,'inspecao',$3,'planned'),($1,$2,'liberacao',$4,'planned')",[org,readyUnit.id,finish.sequence+1,finish.sequence+2]);
const extraSteps=(await db.query("select * from production_order_steps where production_order_id=$1 and step_kind in ('inspecao','liberacao') order by sequence",[readyUnit.id])).rows;
await db.query('select complete_production_step($1,$2)',[org,finish.id]);
for(const step of extraSteps)await db.query('select complete_production_step($1,$2)',[org,step.id]);
await assert.rejects(()=>reopen(extraSteps[0].id),/etapa posterior/);
await reopen(extraSteps[1].id);
assert.equal((await getStep(extraSteps[1].id)).status,'planned');
await db.query('select complete_production_step($1,$2)',[org,extraSteps[1].id]);
// Inspeção sem etapa posterior executada (fluxo legado que termina na inspeção).
await db.query('delete from production_order_steps where id=$1',[extraSteps[1].id]);
await reopen(extraSteps[0].id);
assert.equal((await getStep(extraSteps[0].id)).status,'planned');
await db.query('select complete_production_step($1,$2)',[org,extraSteps[0].id]);
// Início real e conclusões históricas sem retrato também são restaurados corretamente.
await reopen(extraSteps[0].id);
await db.query("update production_order_steps set status='in_progress',actual_start_at='2020-01-01T08:00:00Z' where id=$1",[extraSteps[0].id]);
await assert.rejects(()=>reopen(finish.id),/etapa posterior/);
await db.query('select complete_production_step($1,$2)',[org,extraSteps[0].id]);
await reopen(extraSteps[0].id);
assert.equal((await getStep(extraSteps[0].id)).status,'in_progress');
assert.equal(new Date((await getStep(extraSteps[0].id)).actual_start_at).toISOString(),'2020-01-01T08:00:00.000Z');
await db.query('select complete_production_step($1,$2)',[org,extraSteps[0].id]);
await db.query("delete from audit_logs where entity_id=$1 and action='step_completed'",[extraSteps[0].id]);
await reopen(extraSteps[0].id);
assert.equal((await getStep(extraSteps[0].id)).status,'in_progress');
assert.equal(new Date((await getStep(extraSteps[0].id)).actual_start_at).toISOString(),'2020-01-01T08:00:00.000Z');
await db.query("update production_order_steps set status='planned',actual_start_at=null where id=$1",[extraSteps[0].id]);
await db.query('select complete_production_step($1,$2)',[org,extraSteps[0].id]);
await db.query("delete from audit_logs where entity_id=$1 and action='step_completed'",[extraSteps[0].id]);
await reopen(extraSteps[0].id);
assert.equal((await getStep(extraSteps[0].id)).status,'planned');
assert.equal((await getStep(extraSteps[0].id)).actual_start_at,null);
await db.query('select complete_production_step($1,$2)',[org,extraSteps[0].id]);
console.log('PASS: cura, acabamento, inspeção e liberação; pedido e peça reabertos, etiquetas/impressões preservadas, impressão aceita com o pedido reaberto, estoque e entrega protegidos.');
// 026: forma pronta encurta a preparação para 1 dia útil; sem forma, continua com 5.
assert.equal((await db.query('select preparation_workdays from production_orders where order_id=$1 limit 1',[orderId])).rows[0].preparation_workdays,5);
assert.equal((await db.query('select mold_ready from order_items where id=$1',[item])).rows[0].mold_ready,false);
const engineeringVersion=async parameters=>(await db.query('select create_engineering_parameter_version($1,(select max(version_number) from engineering_parameter_versions where organization_id=$1),$2::jsonb) as result',[org,JSON.stringify({preparationWorkdays:5,castingWorkdays:1,curingCalendarDays:2,finishingWorkdays:1,maxCastingsPerWorkday:4,maximumOrderCalendarDays:90,castingStartTime:'08:00',concreteDensityKgM3:2500,...parameters})])).rows[0].result;
await assert.rejects(()=>engineeringVersion({readyMoldPreparationWorkdays:6}),/não pode durar mais/);
await assert.rejects(()=>engineeringVersion({readyMoldPreparationWorkdays:0}),/forma pronta precisa/);
assert.equal((await engineeringVersion({})).ready_mold_preparation_workdays,1);
const readyOrder=async({startDate,moldReady,simulateReady=moldReady,quantity=2})=>{
  const created=(await db.query('select create_order_header($1,$2::jsonb) as result',[org,JSON.stringify({orderId:crypto.randomUUID(),clientName:'Empresa Teste',startDate})])).rows[0].result;
  const id=created.orderId??created.id,itemId=crypto.randomUUID(),pieceId=crypto.randomUUID();
  const code=String((await db.query("select nextval('prelux_piece_number_seq') as n")).rows[0].n).padStart(7,'0');
  await db.query('select add_order_piece_item($1,$2::jsonb)',[org,JSON.stringify({orderId:id,itemId,pieceId,sequence:1,item:{quantity,moldReady},piece:{code,name:'Pilar 30x30',pieceKind:'pilar',dimensionXcm:30,dimensionYcm:100,dimensionZcm:30,moldCatalogs:{}},plans:[],planningCalendarDays:[]})]);
  const sim=simulateProject({calendarDays:days,orders:[{id,status:'orcamento',startDate,engineeringParameters:{preparationWorkdays:5,readyMoldPreparationWorkdays:1,castingWorkdays:1,curingCalendarDays:2,finishingWorkdays:1,maxCastingsPerWorkday:4,maximumOrderCalendarDays:90,castingStartTime:'08:00',concreteDensityKgM3:2500},items:[{id:itemId,pieceTypeId:pieceId,pieceKind:'pilar',quantity,dimensionXcm:30,dimensionYcm:100,dimensionZcm:30,productionMinutesSnapshot:120,moldReady:simulateReady}]}]}).orders[0];
  for(const unit of sim.units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,preparationWorkdays:unit.preparationWorkdays,calendarDays:days,productionMinutes:120}),{plannedEndDate:unit.finishDate,cureStartDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+86400000).toISOString().slice(0,10),cureEndDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+unit.curingDays*86400000).toISOString().slice(0,10)});
  return {id,itemId,pieceId,sim,commit:async()=>{const revisionNow=await currentRevision();return db.query('select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb) as result',[org,revisionNow,[id],JSON.stringify([{orderId:id,plan:{effectiveStartDate:sim.units[0].castDate,plannedEndDate:sim.plannedEndDate,forecastEndDate:sim.forecastEndDate,units:sim.units}}]),JSON.stringify(days)]);}};
};
const ready=await readyOrder({startDate:'2026-03-02',moldReady:true});
assert.equal((await db.query('select mold_ready from order_items where id=$1',[ready.itemId])).rows[0].mold_ready,true);
assert.deepEqual(ready.sim.units[0].preparationDates,['2026-03-02']);
assert.equal(ready.sim.units[0].castDate,'2026-03-03');
await ready.commit();
const readyPrep=(await db.query("select s.id,s.planned_start_at,s.planned_end_at from production_order_steps s join production_orders po on po.id=s.production_order_id where po.order_id=$1 and s.step_kind='preparacao'",[ready.id])).rows;
assert.equal(readyPrep.length,1);
assert.equal((await db.query("select count(*)::int as n from production_orders where order_id=$1 and preparation_workdays=1",[ready.id])).rows[0].n,2);
// Sem forma pronta no item, o prazo curto gravado na unidade é recusado.
await db.exec('begin');
try{
  await db.query('update order_items set mold_ready=false where id=$1',[ready.itemId]);
  await db.query('create temp table prep_copy on commit drop as select * from production_order_steps where id=$1',[readyPrep[0].id]);
  await db.query('delete from production_order_steps where id=$1',[readyPrep[0].id]);
  await assert.rejects(()=>db.query('insert into production_order_steps select * from prep_copy'),/forma pronta ou forma nova/);
}finally{await db.exec('rollback');}
// Com forma pronta, a mesma etapa reinserida é aceita.
await db.exec('begin');
await db.query('create temp table prep_copy on commit drop as select * from production_order_steps where id=$1',[readyPrep[0].id]);
await db.query('delete from production_order_steps where id=$1',[readyPrep[0].id]);
await db.query('insert into production_order_steps select * from prep_copy');
await db.exec('rollback');
// O plano não pode usar o prazo curto para um item que precisa de forma nova.
const forged=await readyOrder({startDate:'2026-04-06',moldReady:false,simulateReady:true});
await assert.rejects(()=>forged.commit(),/forma pronta/);
assert.equal((await db.query('select count(*)::int as n from production_orders where order_id=$1',[forged.id])).rows[0].n,0);
console.log('PASS: forma pronta grava 1 dia útil de preparação; sem forma continua com 5; o banco recusa prazo curto para item sem forma pronta.');
// Revisão: grupo misto em que a unidade sem forma não informa o prazo também é recusado.
{
  const created=(await db.query('select create_order_header($1,$2::jsonb) as result',[org,JSON.stringify({orderId:crypto.randomUUID(),clientName:'Empresa Teste',startDate:'2026-04-13'})])).rows[0].result;
  const id=created.orderId??created.id;
  const parts=[];
  for(const [sequence,moldReady,length] of [[1,true,100],[2,false,200]]){
    const itemId=crypto.randomUUID(),pieceId=crypto.randomUUID();
    const code=String((await db.query("select nextval('prelux_piece_number_seq') as n")).rows[0].n).padStart(7,'0');
    await db.query('select add_order_piece_item($1,$2::jsonb)',[org,JSON.stringify({orderId:id,itemId,pieceId,sequence,item:{quantity:1,moldReady},piece:{code,name:'Pilar 25x25',pieceKind:'pilar',dimensionXcm:25,dimensionYcm:length,dimensionZcm:25,moldCatalogs:{}},plans:[],planningCalendarDays:[]})]);
    parts.push({id:itemId,pieceTypeId:pieceId,pieceKind:'pilar',quantity:1,sequence,dimensionXcm:25,dimensionYcm:length,dimensionZcm:25,productionMinutesSnapshot:120,moldReady:true});
  }
  const sim=simulateProject({calendarDays:days,orders:[{id,status:'orcamento',startDate:'2026-04-13',items:parts}]}).orders[0];
  assert.equal(sim.units[0].preparationWorkdays,1);
  for(const unit of sim.units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,preparationWorkdays:unit.preparationWorkdays,calendarDays:days,productionMinutes:120}),{plannedEndDate:unit.finishDate,cureStartDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+86400000).toISOString().slice(0,10),cureEndDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+unit.curingDays*86400000).toISOString().slice(0,10)});
  delete sim.units[1].preparationWorkdays;
  const revisionNow=await currentRevision();
  await assert.rejects(()=>db.query('select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb) as result',[org,revisionNow,[id],JSON.stringify([{orderId:id,plan:{effectiveStartDate:sim.units[0].castDate,plannedEndDate:sim.plannedEndDate,forecastEndDate:sim.forecastEndDate,units:sim.units}}]),JSON.stringify(days)]),/forma pronta/);
}
console.log('PASS: grupo misto com prazo ausente numa unidade conta como preparação completa e é recusado com prazo curto.');
// 027: atividade do calendário adia a produção iniciada e replaneja a fila na mesma transação.
{
  const org2=crypto.randomUUID();
  await db.query(`insert into organizations(id,name,slug,timezone) values($1,'Fábrica 2','fabrica-2','America/Sao_Paulo')`,[org2]);
  await db.query(`insert into clients(id,organization_id,name) values($1,$2,'Cliente 2')`,[crypto.randomUUID(),org2]);
  await db.query(`insert into engineering_parameter_versions(organization_id,version_number,preparation_workdays,casting_workdays,curing_calendar_days,finishing_workdays,max_castings_per_workday,maximum_order_calendar_days,casting_start_time,concrete_density_kg_m3) values($1,1,5,1,2,1,4,90,'08:00',2500)`,[org2]);
  await db.query(`insert into calendar_settings(organization_id,default_capacity_minutes) values($1,480)`,[org2]);
  await db.query(`insert into calculation_constants(organization_id,constant_key,numeric_value,unit) values($1,'casting_duration_minutes',120,'min'),($1,'casting_start_hour',8,'h')`,[org2]);
  const revision2=async()=>(await db.query('select revision from factory_plan_revisions where organization_id=$1',[org2])).rows[0].revision;
  const baseDays=buildCalendarDays({startDate:'2026-06-01',endDate:'2026-12-31',settings:{default_capacity_minutes:480}});
  const params={preparationWorkdays:5,readyMoldPreparationWorkdays:1,castingWorkdays:1,curingCalendarDays:2,finishingWorkdays:1,maxCastingsPerWorkday:4,maximumOrderCalendarDays:90,castingStartTime:'08:00',concreteDensityKgM3:2500};
  const makeOrder=async(quantity,width)=>{
    const created=(await db.query('select create_order_header($1,$2::jsonb) as result',[org2,JSON.stringify({orderId:crypto.randomUUID(),clientName:'Cliente 2',startDate:'2026-06-01'})])).rows[0].result;
    const id=created.orderId??created.id,itemId=crypto.randomUUID(),pieceId=crypto.randomUUID();
    const code=String((await db.query("select nextval('prelux_piece_number_seq') as n")).rows[0].n).padStart(7,'0');
    await db.query('select add_order_piece_item($1,$2::jsonb)',[org2,JSON.stringify({orderId:id,itemId,pieceId,sequence:1,item:{quantity,moldReady:false},piece:{code,name:`Pilar ${width}x${width}`,pieceKind:'pilar',dimensionXcm:width,dimensionYcm:100,dimensionZcm:width,moldCatalogs:{}},plans:[],planningCalendarDays:[]})]);
    return {id,itemId,pieceId,quantity,width};
  };
  const plansFor=(orders,calendarDays,existingReservations=[])=>simulateProject({calendarDays,existingReservations,orders:orders.map(order=>({id:order.id,status:'aprovado',startDate:'2026-06-01',engineeringParameters:params,
    items:[{id:order.itemId,pieceTypeId:order.pieceId,pieceKind:'pilar',quantity:order.quantity,dimensionXcm:order.width,dimensionYcm:100,dimensionZcm:order.width,productionMinutesSnapshot:120,moldReady:false}]}))})
    .orders.map(plan=>{
      for(const unit of plan.units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,preparationWorkdays:unit.preparationWorkdays,calendarDays,productionMinutes:120}),
        {plannedEndDate:unit.finishDate,cureStartDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+86400000).toISOString().slice(0,10),cureEndDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+unit.curingDays*86400000).toISOString().slice(0,10)});
      return {orderId:plan.orderId,plan:{effectiveStartDate:plan.units[0].castDate,plannedEndDate:plan.plannedEndDate,forecastEndDate:plan.forecastEndDate,units:plan.units}};
    });
  const A=await makeOrder(2,30),B=await makeOrder(1,35);
  await db.query('select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb)',[org2,await revision2(),[A.id,B.id],JSON.stringify(plansFor([A,B],baseDays)),JSON.stringify(baseDays)]);
  const prepA=(await db.query("select s.id from production_order_steps s join production_orders po on po.id=s.production_order_id where po.order_id=$1 and s.step_kind='preparacao'",[A.id])).rows[0].id;
  await db.query('select complete_production_step($1,$2)',[org2,prepA]);
  const shiftUnits=async orderId=>{
    const units=(await db.query("select po.id,po.order_id,po.status,po.planned_cast_date::text as cast_date,po.planned_finish_date::text as finish_date,po.curing_days,po.production_minutes_snapshot,po.preparation_group_key from production_orders po where po.order_id=$1 order by po.unit_sequence",[orderId])).rows;
    const steps=(await db.query('select s.* from production_order_steps s join production_orders po on po.id=s.production_order_id where po.order_id=$1',[orderId])).rows;
    return units.map(unit=>({id:unit.id,orderId:unit.order_id,status:unit.status,castDate:unit.cast_date,finishDate:unit.finish_date,curingDays:unit.curing_days,productionMinutes:unit.production_minutes_snapshot,
      preparationGroupKey:unit.preparation_group_key,preparationWorkdays:5,finishingWorkdays:1,castStartTime:'08:00',
      steps:steps.filter(step=>step.production_order_id===unit.id).map(step=>({id:step.id,stepKind:step.step_kind,sequence:step.sequence,status:step.status,
        plannedStartAt:step.planned_start_at&&new Date(step.planned_start_at).toISOString(),plannedEndAt:step.planned_end_at&&new Date(step.planned_end_at).toISOString(),durationMinutes:step.duration_minutes}))}));
  };
  const unitsA=await shiftUnits(A.id);
  const holidayDate=unitsA[0].castDate;
  const activity=(id,date,extra={})=>({mode:'save',id,record:{name:'Feriado municipal',kind:'feriado',start_date:date,end_date:date,is_working:false,capacity_minutes:0,priority:20,notes:null,...extra}});
  const holidayId=crypto.randomUUID();
  const newDays=buildCalendarDays({startDate:'2026-06-01',endDate:'2026-12-31',settings:{default_capacity_minutes:480},exceptions:[{id:holidayId,...activity(holidayId,holidayDate).record}]});
  const shifts=planCalendarShifts({calendarDays:newDays,units:unitsA,timeZone:'America/Sao_Paulo'});
  assert.equal(shifts.changes.length,2);
  const plansB=plansFor([B],newDays,[...shifts.castDateByUnit.values()].map(date=>({scheduledDate:date,productionMinutesSnapshot:120,status:'done'})));
  const apply=(revision,act,days,changes,plans)=>db.query('select apply_calendar_activity($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb) as result',[org2,revision,JSON.stringify(act),JSON.stringify(days),JSON.stringify(changes),JSON.stringify(plans)]);
  // Sem a revisão atual nada é gravado.
  await assert.rejects(async()=>apply((await revision2())-1,activity(holidayId,holidayDate),newDays,shifts.changes,plansB),/mudaram/);
  assert.equal((await db.query('select count(*)::int as n from calendar_exceptions where id=$1',[holidayId])).rows[0].n,0);
  // Antes da 027 a reconstrução do calendário falhava neste dia, que tinha concretagem.
  await db.exec('begin');
  await assert.rejects(()=>db.query('update calendar_days set is_working=false,capacity_minutes=0 where organization_id=$1 and date=$2',[org2,holidayDate]),/capacidade abaixo/);
  await db.exec('rollback');
  const labelsOfB=async()=>(await db.query('select production_order_id,version_number from production_labels where order_id=$1',[B.id])).rows;
  const labelsB=await labelsOfB();
  assert.equal(labelsB.length,1);
  const applied=(await apply(await revision2(),activity(holidayId,holidayDate),newDays,shifts.changes,plansB)).rows[0].result;
  assert.equal(applied.shiftedUnitCount,2);
  assert.equal(applied.replannedOrderCount,1);
  // 028: a unidade de B foi recriada pelo replanejamento; a etiqueta é a mesma.
  assert.notEqual((await db.query('select id from production_orders where order_id=$1',[B.id])).rows[0].id,labelsB[0].production_order_id);
  assert.deepEqual(await labelsOfB(),labelsB);
  assert.equal((await db.query('select is_working from calendar_days where organization_id=$1 and date=$2',[org2,holidayDate])).rows[0].is_working,false);
  const castAfter=(await db.query("select distinct po.planned_cast_date::text as d from production_orders po where po.organization_id=$1",[org2])).rows.map(row=>row.d);
  assert.ok(!castAfter.includes(holidayDate),'nenhuma concretagem fica no feriado');
  assert.equal((await db.query('select count(*)::int as n from production_schedules where organization_id=$1 and work_date=$2',[org2,holidayDate])).rows[0].n,0);
  const movedA=(await db.query("select po.planned_cast_date::text as cast_date,s.status,s.planned_start_at,(select c.planned_end_at from production_order_steps c where c.production_order_id=po.id and c.step_kind='concretagem') as cast_end,(select c.planned_start_at from production_order_steps c where c.production_order_id=po.id and c.step_kind='cura') as cure_start from production_orders po join production_order_steps s on s.production_order_id=po.id and s.step_kind='concretagem' where po.order_id=$1",[A.id])).rows;
  assert.ok(movedA.every(row=>row.cast_date===shifts.changes[0].castDate&&row.status==='in_progress'&&row.cure_start.getTime()===row.cast_end.getTime()));
  assert.equal((await db.query("select sum(planned_minutes)::int as n from production_schedules where order_id=$1 and work_date=$2",[A.id,shifts.changes[0].castDate])).rows[0].n,240);
  assert.equal((await db.query("select status::text from production_schedules where order_id=$1",[A.id])).rows[0].status,'in_progress');
  assert.equal((await db.query('select planned_end_date::text as d from orders where id=$1',[A.id])).rows[0].d,shifts.orders[0].plannedEndDate);
  assert.equal((await db.query('select count(*)::int as n from production_orders where order_id=$1',[B.id])).rows[0].n,1);
  assert.equal((await db.query("select count(*)::int as n from audit_logs where entity_id=$1 and action='calendar_activity_applied'",[holidayId])).rows[0].n,1);
  // O adiamento não antecipa etapas nem mexe em etapa concluída.
  const otherId=crypto.randomUUID();
  await db.exec('begin');
  const earlier={...shifts.changes[0],castDate:holidayDate,steps:[]};
  await assert.rejects(async()=>apply(await revision2(),activity(otherId,'2026-12-01'),[],[earlier],[]),/antecipar/);
  await db.exec('rollback');
  await db.exec('begin');
  const prepDone=(await shiftUnits(A.id)).flatMap(unit=>unit.steps).find(step=>step.stepKind==='preparacao');
  const touchDone={...shifts.changes[0],castDate:shifts.changes[0].castDate,finishDate:shifts.changes[0].finishDate,steps:[{...prepDone,plannedStartAt:prepDone.plannedStartAt,plannedEndAt:prepDone.plannedEndAt}]};
  await assert.rejects(async()=>apply(await revision2(),activity(otherId,'2026-12-01'),[],[touchDone],[]),/concluída/);
  await db.exec('rollback');
  // Concretagem concluída: o dia não pode perder a capacidade, e nada fica gravado.
  const castStep=(await db.query("select s.id from production_order_steps s join production_orders po on po.id=s.production_order_id where po.order_id=$1 and s.step_kind='concretagem' limit 1",[A.id])).rows[0].id;
  await db.query('select complete_production_step($1,$2)',[org2,castStep]);
  const doneDate=shifts.changes[0].castDate;
  const blockedId=crypto.randomUUID();
  const blockedDays=buildCalendarDays({startDate:doneDate,endDate:doneDate,settings:{default_capacity_minutes:480},exceptions:[{id:blockedId,...activity(blockedId,doneDate).record}]});
  assert.throws(()=>planCalendarShifts({calendarDays:blockedDays,units:[],fixedLoads:[{date:doneDate,minutes:240}]}),/concretagem concluída/);
  await assert.rejects(async()=>apply(await revision2(),activity(blockedId,doneDate),blockedDays,[],[]),/capacidade/);
  assert.equal((await db.query('select count(*)::int as n from calendar_exceptions where id=$1',[blockedId])).rows[0].n,0);
  // Remover a atividade reabre o dia; a produção já adiada não é antecipada.
  const restoredDays=buildCalendarDays({startDate:holidayDate,endDate:holidayDate,settings:{default_capacity_minutes:480}});
  const removed=(await apply(await revision2(),{mode:'delete',id:holidayId},restoredDays,[],plansFor([B],baseDays,[...shifts.castDateByUnit.values()].map(date=>({scheduledDate:date,productionMinutesSnapshot:120,status:'done'}))))).rows[0].result;
  assert.equal(removed.activity.is_active,false);
  assert.equal((await db.query('select is_working from calendar_days where organization_id=$1 and date=$2',[org2,holidayDate])).rows[0].is_working,true);
  assert.equal((await db.query('select planned_cast_date::text as d from production_orders where order_id=$1 limit 1',[A.id])).rows[0].d,doneDate);
  // Sem a simulação da fila, a Edge Function adia também o pedido que não começou e o mantém na fila.
  const unitsB=await shiftUnits(B.id);
  const holidayB=unitsB[0].castDate;
  assert.notEqual(holidayB,doneDate);
  const keepId=crypto.randomUUID();
  const keepDays=buildCalendarDays({startDate:'2026-06-01',endDate:'2026-12-31',settings:{default_capacity_minutes:480},exceptions:[{id:keepId,...activity(keepId,holidayB).record}]});
  const shiftsB=planCalendarShifts({calendarDays:keepDays,units:[...await shiftUnits(A.id),...unitsB],timeZone:'America/Sao_Paulo',changedDates:new Set([holidayB])});
  assert.deepEqual(shiftsB.changes.map(change=>change.unitId),unitsB.map(unit=>unit.id));
  await assert.rejects(async()=>apply(await revision2(),activity(keepId,holidayB),keepDays,shiftsB.changes,[]),/Somente pedidos com produção iniciada/);
  await assert.rejects(async()=>apply(await revision2(),{...activity(keepId,holidayB),keepOrderIds:[A.id,B.id]},keepDays,shiftsB.changes,[{orderId:B.id,plan:{units:[]}}]),/mantida/);
  assert.equal((await db.query('select count(*)::int as n from calendar_exceptions where id=$1',[keepId])).rows[0].n,0);
  const kept=(await apply(await revision2(),{...activity(keepId,holidayB),keepOrderIds:[A.id,B.id]},keepDays,shiftsB.changes,[])).rows[0].result;
  assert.equal(kept.shiftedUnitCount,1);
  assert.equal(kept.replannedOrderCount,0);
  assert.deepEqual((await db.query('select planned_cast_date::text as d,status::text as status from production_orders where order_id=$1',[B.id])).rows,[{d:shiftsB.changes[0].castDate,status:'planned'}]);
  assert.equal((await db.query('select count(*)::int as n from production_schedules where order_id=$1 and work_date=$2',[B.id,holidayB])).rows[0].n,0);
  assert.equal((await db.query('select sum(planned_minutes)::int as n from production_schedules where order_id=$1 and work_date=$2',[B.id,shiftsB.changes[0].castDate])).rows[0].n,120);
  assert.equal((await db.query('select planned_end_date::text as d from orders where id=$1',[B.id])).rows[0].d,shiftsB.orders[0].plannedEndDate);
  assert.equal((await db.query('select count(*)::int as n from production_orders where order_id=$1',[A.id])).rows[0].n,2);
  const keptLog=(await db.query("select payload from audit_logs where entity_id=$1 and action='calendar_activity_applied'",[keepId])).rows[0].payload;
  assert.deepEqual([...keptLog.keptOrderIds].sort(),[A.id,B.id].sort());
}
console.log('PASS: feriado sobre produção iniciada adia concretagem, cura e acabamento, replaneja a fila e grava tudo junto; revisão antiga, antecipação, etapa concluída e concretagem concluída são recusadas sem gravar nada; sem a simulação da fila, o pedido aprovado mantido é adiado em vez de liberado.');
// 028: a etiqueta nasce na aprovação, segue a posição da peça no replanejamento e é anulada na retirada.
{
  const labelsOf=async id=>(await db.query('select production_order_id,order_item_id,unit_sequence,version_number from production_labels where order_id=$1 order by unit_sequence',[id])).rows;
  const unitsOf=async id=>(await db.query("select id,unit_sequence from production_orders where order_id=$1 and status not in ('cancelled','scrapped') order by unit_sequence",[id])).rows;
  const print=labels=>db.query('select record_production_label_prints($1,$2::jsonb,$3,$4) as result',[org,JSON.stringify(labels.map(entry=>({productionOrderId:entry.production_order_id,versionNumber:entry.version_number}))),crypto.randomUUID(),'Impressor teste']);
  const printsOf=async id=>(await db.query('select count(*)::int as n from production_label_print_events where production_order_id=$1',[id])).rows[0].n;
  const voidedOf=async id=>(await db.query('select unit_sequence from production_labels where order_id=$1 and voided_at is not null order by unit_sequence',[id])).rows.map(row=>row.unit_sequence);
  const approved=await readyOrder({startDate:'2026-03-16',moldReady:true});
  // Orçamento ainda não tem etiqueta.
  assert.equal((await db.query('select ensure_order_labels($1,$2) as n',[org,approved.id])).rows[0].n,0);
  await approved.commit();
  const first=await labelsOf(approved.id);
  const firstUnits=await unitsOf(approved.id);
  assert.equal(first.length,2);
  assert.deepEqual(first.map(entry=>entry.production_order_id),firstUnits.map(unit=>unit.id));
  assert.ok(first.every(entry=>entry.version_number===1));
  // Impressão antes de a produção começar.
  await print(first);
  // Replanejar o pedido aprovado recria as unidades; as etiquetas continuam as mesmas.
  const sim=approved.sim;
  await db.query('select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb)',[org,await currentRevision(),[],JSON.stringify([{orderId:approved.id,plan:{effectiveStartDate:sim.units[0].castDate,plannedEndDate:sim.plannedEndDate,forecastEndDate:sim.forecastEndDate,units:sim.units}}]),JSON.stringify(days)]);
  const replanned=await unitsOf(approved.id);
  assert.equal(replanned.length,2);
  assert.ok(replanned.every(unit=>!firstUnits.some(old=>old.id===unit.id)),'o replanejamento recria as unidades');
  assert.deepEqual(await labelsOf(approved.id),first);
  assert.equal(await printsOf(first[0].production_order_id),1);
  await print(first);
  // Uma mudança no pedido cria a versão 2; a versão 1 deixa de ser impressa.
  await db.query("update orders set observations='Entrega pelo portão 2' where id=$1",[approved.id]);
  const second=await labelsOf(approved.id);
  assert.deepEqual(second.map(entry=>[entry.production_order_id,entry.version_number]),first.map(entry=>[entry.production_order_id,2]));
  await assert.rejects(()=>print(first),/versão atual/);
  await print(second);
  assert.equal((await db.query('select count(*)::int as n from production_label_versions where production_order_id=any($1::uuid[])',[first.map(entry=>entry.production_order_id)])).rows[0].n,4);
  // Retirar a peça anula a etiqueta dela; versões e impressões ficam no banco.
  await db.query('select withdraw_production_unit($1,$2)',[org,replanned[1].id]);
  assert.equal((await labelsOf(approved.id)).length,2);
  assert.deepEqual(await voidedOf(approved.id),[2]);
  await assert.rejects(()=>print([second[1]]),/peça ativa/);
  assert.equal(await printsOf(second[1].production_order_id),3);
  await print([second[0]]);
  // Pedido cancelado não imprime.
  await db.query("update orders set status='cancelado' where id=$1",[approved.id]);
  await assert.rejects(()=>print([second[0]]),/pedido aprovado/);
  // Retirar a primeira de três peças e replanejar: as outras mantêm posição e etiqueta,
  // a retirada não volta a valer, e a peça acrescentada depois ganha uma posição nunca usada.
  const trio=await readyOrder({startDate:'2026-03-30',moldReady:true,quantity:3});
  await trio.commit();
  const trioLabels=await labelsOf(trio.id);
  assert.deepEqual(trioLabels.map(entry=>entry.unit_sequence),[1,2,3]);
  await print(trioLabels);
  await db.query('select withdraw_production_unit($1,$2)',[org,(await unitsOf(trio.id))[0].id]);
  assert.deepEqual(await voidedOf(trio.id),[1]);
  const replanTrio=async(quantity,planned=quantity)=>{
    const sim=simulateProject({calendarDays:days,orders:[{id:trio.id,status:'aprovado',startDate:'2026-03-30',engineeringParameters:{preparationWorkdays:5,readyMoldPreparationWorkdays:1,castingWorkdays:1,curingCalendarDays:2,finishingWorkdays:1,maxCastingsPerWorkday:4,maximumOrderCalendarDays:90,castingStartTime:'08:00',concreteDensityKgM3:2500},items:[{id:trio.itemId,pieceTypeId:trio.pieceId,pieceKind:'pilar',quantity,dimensionXcm:30,dimensionYcm:100,dimensionZcm:30,productionMinutesSnapshot:120,moldReady:true}]}]}).orders[0];
    for(const unit of sim.units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,preparationWorkdays:unit.preparationWorkdays,calendarDays:days,productionMinutes:120}),{plannedEndDate:unit.finishDate,cureStartDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+86400000).toISOString().slice(0,10),cureEndDate:new Date(Date.parse(unit.castDate+'T00:00:00Z')+unit.curingDays*86400000).toISOString().slice(0,10)});
    // planned < quantity simula falta de capacidade: o simulador deixa as últimas peças fora do plano.
    await db.query('select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb)',[org,await currentRevision(),[],JSON.stringify([{orderId:trio.id,plan:{effectiveStartDate:sim.units[0].castDate,plannedEndDate:sim.plannedEndDate,forecastEndDate:sim.forecastEndDate,units:sim.units.slice(0,planned)}}]),JSON.stringify(days)]);
  };
  await replanTrio(2);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3]);
  assert.deepEqual(await labelsOf(trio.id),trioLabels);
  await print(trioLabels.slice(1));
  await assert.rejects(()=>print([trioLabels[0]]),/peça ativa/);
  await db.query('update order_items set quantity=3 where id=$1',[trio.itemId]);
  await replanTrio(3);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3,4]);
  const grown=await labelsOf(trio.id);
  assert.deepEqual(grown.map(entry=>[entry.unit_sequence,entry.version_number]),[[1,1],[2,1],[3,1],[4,1]]);
  assert.deepEqual(grown.slice(0,3),trioLabels);
  await assert.rejects(()=>print([trioLabels[0]]),/peça ativa/);
  await print([grown[3]]);
  // Item com menos peças: a posição que sobrou é anulada e não volta a ser usada.
  await db.query('update order_items set quantity=2 where id=$1',[trio.itemId]);
  await replanTrio(2);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3]);
  assert.deepEqual(await voidedOf(trio.id),[1,4]);
  await assert.rejects(()=>print([grown[3]]),/peça ativa/);
  await db.query('update order_items set quantity=3 where id=$1',[trio.itemId]);
  await replanTrio(3);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3,5]);
  assert.deepEqual(await voidedOf(trio.id),[1,4]);
  const regrown=await labelsOf(trio.id);
  assert.deepEqual(regrown.slice(0,4),grown);
  assert.deepEqual([regrown[4].unit_sequence,regrown[4].version_number],[5,1]);
  await print([regrown[4]]);
  // Falta de capacidade: o plano programa só duas das três peças. A terceira
  // continua no pedido com a etiqueta valendo e volta à mesma posição.
  await replanTrio(3,2);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3]);
  assert.deepEqual(await voidedOf(trio.id),[1,4]);
  await assert.rejects(()=>print([regrown[4]]),/peça ativa/);
  await replanTrio(3);
  assert.deepEqual((await unitsOf(trio.id)).map(unit=>unit.unit_sequence),[2,3,5]);
  assert.deepEqual(await labelsOf(trio.id),regrown);
  await print([regrown[4]]);
  // Preenchimento da migration: pedido aprovado antes da 028 recebe as etiquetas; repetir não cria versão.
  const legacy=await readyOrder({startDate:'2026-03-23',moldReady:true});
  await legacy.commit();
  await db.query('delete from production_labels where order_id=$1',[legacy.id]);
  await db.query('delete from production_label_versions where order_id=$1',[legacy.id]);
  const backfill=labelsMigration.match(/do \$backfill\$[\s\S]*?\$backfill\$;/)[0];
  await db.exec(backfill);
  const filled=await labelsOf(legacy.id);
  assert.deepEqual(filled.map(entry=>[entry.unit_sequence,entry.version_number]),[[1,1],[2,1]]);
  await db.exec(backfill);
  assert.deepEqual(await labelsOf(legacy.id),filled);
  // O preenchimento também anula a etiqueta antiga cuja própria unidade foi retirada.
  await db.query('update production_labels set voided_at=null where order_id=$1 and unit_sequence=1',[trio.id]);
  await db.exec(backfill);
  assert.deepEqual(await voidedOf(trio.id),[1,4]);
  assert.deepEqual(await voidedOf(legacy.id),[]);
}
console.log('PASS: etiqueta gerada na aprovação e impressa antes da produção; replanejamento recria as unidades sem trocar etiqueta, versão ou impressões; mudança no pedido cria a versão 2; retirada anula a etiqueta e guarda o histórico; depois de retirar a primeira peça, o replanejamento mantém as posições 2 e 3 e a peça nova recebe a 4, sem reaproveitar a etiqueta retirada; item com menos peças anula a posição que sobrou, e a peça acrescentada depois recebe a 5; a peça que fica fora do plano por falta de capacidade mantém a etiqueta e volta à mesma posição; pedido cancelado não imprime; o preenchimento da migration é idempotente e anula a etiqueta antiga de unidade retirada.');
}catch(e){console.error(e.message,e.detail||'',e.where||'');process.exitCode=1;}finally{await db.close();}

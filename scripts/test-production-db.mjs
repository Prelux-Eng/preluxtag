import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
const root=fileURLToPath(new URL('../',import.meta.url)).replace(/[\\/]$/, '');
const {simulateProject}=await import(pathToFileURL(root+'/supabase/functions/_shared/project-domain.js'));
const {buildCalendarDays}=await import(pathToFileURL(root+'/supabase/functions/_shared/calendar.js'));
const {buildDailyProductionSteps}=await import(pathToFileURL(root+'/supabase/functions/_shared/production-phases.js'));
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
await db.exec(fs.readFileSync(root+'/database/024_harden_step_timing.sql','utf8'));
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
for(const unit of scenario.orders[0].units) Object.assign(unit,buildDailyProductionSteps({castDate:unit.castDate,finishDate:unit.finishDate,preparationDates:unit.preparationDates,calendarDays:days,productionMinutes:120}),{plannedEndDate:unit.finishDate});
const plan=scenario.orders[0];
const revision=(await db.query('select revision from factory_plan_revisions where organization_id=$1',[org])).rows[0].revision;
const result=(await db.query(`select commit_factory_simulation($1,$2,$3,$4::jsonb,$5::jsonb) as result`,[org,revision,[orderId],JSON.stringify([{orderId,plan:{effectiveStartDate:plan.units[0].castDate,plannedEndDate:plan.plannedEndDate,forecastEndDate:plan.forecastEndDate,units:plan.units}}]),JSON.stringify(days)])).rows[0].result;
assert.equal(result.scheduledUnitCount,5);
assert.equal((await db.query('select count(*)::int as n from allocations')).rows[0].n,0);
assert.equal((await db.query("select count(*)::int as n from production_order_steps where step_kind='preparacao'")).rows[0].n,1);
assert.equal((await db.query('select sum(planned_minutes)::int as n from production_schedules')).rows[0].n,600);
console.log('PASS: números aleatórios, cadastro sem formas e confirmação transacional de 5 peças com uma preparação, sem alocações.');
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
// 024: as constantes antigas não abrem exceção; cada etapa fica presa ao dia, ao horário e à duração da unidade.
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
assert.equal((await db.query('select count(*)::int as n from production_labels')).rows[0].n,4);
console.log('PASS: preparação bloqueia concretagem do grupo; retirada preserva carga; concluir as peças restantes gera 4 etiquetas.');
}catch(e){console.error(e.message,e.detail||'',e.where||'');process.exitCode=1;}finally{await db.close();}

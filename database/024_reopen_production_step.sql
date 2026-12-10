begin;

-- Guarda o estado exato anterior às novas conclusões para restaurá-lo na correção.
create or replace function public.audit_production_step_completion()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status='done' and old.status<>'done' then
    insert into public.audit_logs(organization_id,entity_name,entity_id,action,payload)
      values(new.organization_id,'production_order_steps',new.id,'step_completed',
        pg_catalog.jsonb_build_object('before',to_jsonb(old),'after',to_jsonb(new)));
  end if;
  return new;
end; $$;
revoke all on function public.audit_production_step_completion() from public,anon,authenticated;
create trigger audit_production_step_completion after update of status on public.production_order_steps
  for each row execute function public.audit_production_step_completion();

-- Correção de apontamento: não apaga execução, etiquetas nem histórico de impressão.
-- Somente o servidor, com a organização fixa, pode chamar esta operação.
create or replace function public.reopen_production_step(
  p_org_id uuid, p_step_id uuid, p_expected_end_at timestamptz,
  p_reason text, p_actor_label text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_step public.production_order_steps;
  v_unit public.production_orders;
  v_order public.orders;
  v_ids uuid[];
  v_before jsonb;
  v_after jsonb;
  v_actor text := btrim(coalesce(p_actor_label, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_original jsonb;
  v_status text;
  v_start timestamptz;
begin
  if length(v_actor) not between 1 and 120 or length(v_reason) not between 1 and 1000 then
    raise exception 'Informe o responsável (até 120 caracteres) e o motivo (até 1000 caracteres) da correção.' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0));
  select s.* into v_step from public.production_order_steps s
    where s.organization_id=p_org_id and s.id=p_step_id;
  if not found then raise exception 'Etapa de produção não encontrada.' using errcode='23503'; end if;
  -- Pedido antes de unidades/etapas/etiquetas, como na impressão das etiquetas.
  select o.* into v_order from public.orders o join public.production_orders po
    on po.order_id=o.id and po.organization_id=o.organization_id
    where po.organization_id=p_org_id and po.id=v_step.production_order_id for update of o;
  select po.* into v_unit from public.production_orders po
    where po.organization_id=p_org_id and po.id=v_step.production_order_id;
  if v_order.id is null or v_order.status not in ('aprovado','atrasado','em_producao','concluido')
    or v_unit.status not in ('planned','in_progress','done','pronta') then
    raise exception 'Pedido entregue, cancelado ou unidade retirada não aceita retorno de etapa.' using errcode='23514';
  end if;
  if v_step.status <> 'done' or p_expected_end_at is null
    or v_step.actual_end_at is distinct from p_expected_end_at then
    raise exception 'A conclusão desta etapa mudou. Atualize a produção antes de corrigir.' using errcode='23514';
  end if;

  select array_agg(po.id order by po.id) into v_ids from public.production_orders po
    where po.organization_id=p_org_id and po.order_id=v_order.id
      and po.status not in ('cancelled','scrapped')
      and (po.id=v_unit.id or (v_step.step_kind='preparacao' and v_unit.preparation_group_key is not null
        and po.preparation_group_key=v_unit.preparation_group_key));
  perform 1 from public.production_orders po where po.organization_id=p_org_id and po.id=any(v_ids)
    order by po.id for update;
  perform 1 from public.production_order_steps s where s.organization_id=p_org_id and s.production_order_id=any(v_ids)
    order by s.production_order_id,s.sequence for update;

  -- Apenas a concretagem iniciada automaticamente pode voltar junto da preparação.
  if exists (select 1 from public.production_order_steps s
    where s.organization_id=p_org_id and s.production_order_id=any(v_ids) and s.id<>p_step_id
      and (s.production_order_id<>v_unit.id or s.sequence>v_step.sequence)
      and (s.status='done' or s.actual_end_at is not null
        or ((s.status='in_progress' or s.actual_start_at is not null)
          and not (v_step.step_kind='preparacao' and s.step_kind='concretagem')))) then
    raise exception 'Há uma etapa posterior iniciada ou concluída. Desfaça primeiro a última conclusão; na preparação, confira todas as peças do grupo.' using errcode='23514';
  end if;
  if exists (select 1 from public.stock_movements sm join public.order_items oi
      on oi.organization_id=sm.organization_id and oi.piece_type_id=sm.piece_type_id
    join public.production_orders po on po.order_item_id=oi.id and po.organization_id=oi.organization_id
    where sm.organization_id=p_org_id and sm.order_id=v_order.id and po.id=any(v_ids))
    or exists (select 1 from public.stock_reservations sr join public.production_orders po
      on po.order_item_id=sr.order_item_id and po.organization_id=sr.organization_id
      where sr.organization_id=p_org_id and po.id=any(v_ids) and sr.status::text<>'released') then
    raise exception 'A peça tem movimentação ou reserva de estoque. Regularize o estoque antes de retornar a etapa.' using errcode='23514';
  end if;

  select pg_catalog.jsonb_build_object(
    'orderStatus',v_order.status,
    'units',(select jsonb_agg(to_jsonb(po) order by po.id) from public.production_orders po where po.organization_id=p_org_id and po.id=any(v_ids)),
    'steps',(select jsonb_agg(to_jsonb(s) order by s.production_order_id,s.sequence) from public.production_order_steps s where s.organization_id=p_org_id and s.production_order_id=any(v_ids)),
    'labels',(select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) from public.production_labels l where l.organization_id=p_org_id and l.order_id=v_order.id),
    'schedules',(select coalesce(jsonb_agg(to_jsonb(ps)), '[]'::jsonb) from public.production_schedules ps where ps.organization_id=p_org_id and ps.order_id=v_order.id),
    'capacityEvents',(select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb) from public.production_capacity_events e where e.organization_id=p_org_id and e.source_unit_id=any(v_ids))
  ) into v_before;

  select a.payload->'before' into v_original from public.audit_logs a
    where a.organization_id=p_org_id and a.entity_id=p_step_id and a.action='step_completed'
      and (a.payload->'after'->>'actual_end_at')::timestamptz=v_step.actual_end_at
    order by a.created_at desc,a.id desc limit 1;
  if v_original is not null and v_original->>'status' in ('planned','in_progress') then
    v_status:=v_original->>'status';
    v_start:=(v_original->>'actual_start_at')::timestamptz;
  else
    -- Histórico anterior à auditoria: a conclusão criava início=fim quando não havia início real.
    v_status:=case when v_step.actual_start_at=v_step.actual_end_at then 'planned' else 'in_progress' end;
    v_start:=case when v_status='planned' then null else v_step.actual_start_at end;
  end if;
  update public.production_order_steps set status=v_status,actual_start_at=v_start,actual_end_at=null
    where organization_id=p_org_id and id=p_step_id;
  if v_step.step_kind='preparacao' then
    update public.production_order_steps set status='planned',actual_start_at=null,actual_end_at=null
      where organization_id=p_org_id and production_order_id=any(v_ids)
        and step_kind='concretagem' and status='in_progress';
  end if;
  update public.production_orders po set status=case when exists (
    select 1 from public.production_order_steps s where s.organization_id=p_org_id and s.production_order_id=po.id
      and (s.status in ('done','in_progress') or s.actual_start_at is not null)
    ) then 'in_progress' else 'planned' end
    where po.organization_id=p_org_id and po.id=any(v_ids);
  if v_step.step_kind='concretagem' then
    -- A concretagem foi apontada por engano; não deixar carga fantasma para uma retirada futura.
    delete from public.production_capacity_events where organization_id=p_org_id and source_unit_id=v_unit.id;
  end if;
  -- Reabrir a última peça reabre o pedido. Nenhuma quantidade ou data planejada muda.
  update public.orders set status='em_producao' where organization_id=p_org_id and id=v_order.id
    and status<>'em_producao';
  update public.production_schedules ps set status=case when exists (
    select 1 from public.production_orders po join public.production_order_steps s
      on s.production_order_id=po.id and s.organization_id=po.organization_id
    where po.organization_id=p_org_id and po.order_item_id=ps.order_item_id
      and po.planned_cast_date=ps.work_date and po.status not in ('cancelled','scrapped')
      and (s.status in ('done','in_progress') or s.actual_start_at is not null)
    ) then 'in_progress'::public.production_schedule_status else 'planned'::public.production_schedule_status end
    where ps.organization_id=p_org_id and ps.order_id=v_order.id and ps.status::text<>'cancelled'
      and exists (select 1 from public.production_orders po where po.organization_id=p_org_id
        and po.id=any(v_ids) and po.order_item_id=ps.order_item_id and po.planned_cast_date=ps.work_date);

  select pg_catalog.jsonb_build_object(
    'orderStatus','em_producao',
    'units',(select jsonb_agg(to_jsonb(po) order by po.id) from public.production_orders po where po.organization_id=p_org_id and po.id=any(v_ids)),
    'steps',(select jsonb_agg(to_jsonb(s) order by s.production_order_id,s.sequence) from public.production_order_steps s where s.organization_id=p_org_id and s.production_order_id=any(v_ids))
  ) into v_after;
  insert into public.audit_logs(organization_id,entity_name,entity_id,action,actor_label,payload)
    values(p_org_id,'production_order_steps',p_step_id,'completion_reverted',v_actor,
      pg_catalog.jsonb_build_object('reason',v_reason,'stepKind',v_step.step_kind,'orderId',v_order.id,
        'affectedUnitIds',to_jsonb(v_ids),'before',v_before,'after',v_after));
  return pg_catalog.jsonb_build_object('orderId',v_order.id,'productionOrderId',v_unit.id,
    'stepId',p_step_id,'stepKind',v_step.step_kind,'affectedUnitCount',cardinality(v_ids),
    'unitStatus',(select status from public.production_orders where organization_id=p_org_id and id=v_unit.id),
    'stepStatus',v_status,'orderStatus','em_producao');
end; $$;
revoke all on function public.reopen_production_step(uuid,uuid,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.reopen_production_step(uuid,uuid,timestamptz,text,text) to service_role;

-- UNNEST de múltiplos arrays exige ROWS FROM quando o nome é qualificado.
CREATE OR REPLACE FUNCTION public.record_production_label_prints(p_org_id uuid, p_labels jsonb, p_idempotency_key uuid, p_actor_label text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entry jsonb;
  v_unit_id uuid;
  v_version integer;
  v_order_id uuid;
  v_candidate_order_id uuid;
  v_ids uuid[] := array[]::uuid[];
  v_versions integer[] := array[]::integer[];
  v_actor text := btrim(coalesce(p_actor_label, ''));
  v_fingerprint text;
  v_existing_count integer;
  v_existing_fingerprint text;
  v_events jsonb;
begin
  if p_org_id is null or p_idempotency_key is null then
    raise exception 'Unidade e chave da solicitação são obrigatórias.' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.jsonb_typeof(p_labels), '') <> 'array' then
    raise exception 'Informe uma lista de etiquetas válida.' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_labels) not between 1 and 5000 then
    raise exception 'Informe entre 1 e 5.000 etiquetas.' using errcode = '22023';
  end if;
  if pg_catalog.length(v_actor) not between 1 and 120 then
    raise exception 'Informe o nome de quem está solicitando a impressão (máximo de 120 caracteres).' using errcode = '22023';
  end if;

  for v_entry in select value from pg_catalog.jsonb_array_elements(p_labels)
  loop
    if pg_catalog.jsonb_typeof(v_entry) <> 'object'
      or coalesce(v_entry->>'productionOrderId', '') = ''
      or coalesce(v_entry->>'versionNumber', '') !~ '^[1-9][0-9]*$' then
      raise exception 'Uma das etiquetas solicitadas é inválida.' using errcode = '22023';
    end if;
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    if v_unit_id = any(v_ids) then
      raise exception 'A lista contém a mesma unidade mais de uma vez.' using errcode = '22023';
    end if;
    v_ids := pg_catalog.array_append(v_ids, v_unit_id);
    v_versions := pg_catalog.array_append(v_versions, v_version);
  end loop;

  select pg_catalog.md5(p_org_id::text || E'\n' || v_actor || E'\n' ||
    coalesce(pg_catalog.string_agg(x.unit_id::text || ':' || x.version_number::text,
      E'\n' order by x.unit_id), ''))
  into v_fingerprint
  from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_org_id::text || ':' || p_idempotency_key::text, 0)
  );

  -- Usa a mesma ordem de bloqueios da geração: pedido, depois unidade e
  -- etiqueta. Isso evita imprimir uma versão antiga e reduz risco de deadlock.
  for v_candidate_order_id in
    select distinct l.order_id
    from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number)
    join public.production_labels l on l.production_order_id = x.unit_id
      and l.version_number = x.version_number and l.organization_id = p_org_id
    order by l.order_id
  loop
    select o.id into v_order_id from public.orders o
    where o.organization_id = p_org_id and o.id = v_candidate_order_id
      and o.status in ('concluido', 'entregue')
    for share;
    if not found or not public.order_all_units_ready(p_org_id, v_candidate_order_id) then
      raise exception 'As etiquetas exigem um pedido concluído com todas as unidades prontas.' using errcode = '23514';
    end if;
  end loop;

  -- Mantém cada versão e unidade bloqueadas até terminar o registro.
  for v_entry in
    select pg_catalog.jsonb_build_object('productionOrderId', x.unit_id,
      'versionNumber', x.version_number)
    from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number)
    order by x.unit_id
  loop
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    select l.order_id into v_order_id
    from public.production_labels l
    join public.production_orders po on po.id = l.production_order_id
      and po.organization_id = l.organization_id
    where l.organization_id = p_org_id and l.production_order_id = v_unit_id
      and l.version_number = v_version and po.status = 'pronta'
    for share of po, l;
    if not found then
      raise exception 'A etiqueta não é a versão atual de uma unidade pronta de pedido concluído.' using errcode = '23514';
    end if;
  end loop;

  select count(*), min(e.request_fingerprint)
    into v_existing_count, v_existing_fingerprint
  from public.production_label_print_events e
  where e.organization_id = p_org_id and e.idempotency_key = p_idempotency_key;
  if v_existing_count > 0 then
    if v_existing_count <> pg_catalog.cardinality(v_ids)
      or v_existing_fingerprint is distinct from v_fingerprint
      or exists (select 1 from public.production_label_print_events e
        where e.organization_id = p_org_id and e.idempotency_key = p_idempotency_key
          and e.request_fingerprint is distinct from v_fingerprint) then
      raise exception 'A chave desta solicitação já foi usada com outro conteúdo.' using errcode = '23505';
    end if;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) order by e.production_order_id), '[]'::jsonb)
      into v_events
    from public.production_label_print_events e
    where e.organization_id = p_org_id and e.idempotency_key = p_idempotency_key;
    return pg_catalog.jsonb_build_object('idempotent', true, 'events', v_events);
  end if;

  for v_entry in
    select pg_catalog.jsonb_build_object('productionOrderId', x.unit_id,
      'versionNumber', x.version_number)
    from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number)
    order by x.unit_id
  loop
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    insert into public.production_label_print_events (
      organization_id, production_order_id, version_number,
      idempotency_key, request_fingerprint, printed_by
    ) values (p_org_id, v_unit_id, v_version,
      p_idempotency_key, v_fingerprint, v_actor);
  end loop;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) order by e.production_order_id), '[]'::jsonb)
    into v_events
  from public.production_label_print_events e
  where e.organization_id = p_org_id and e.idempotency_key = p_idempotency_key;
  return pg_catalog.jsonb_build_object('idempotent', false, 'events', v_events);
end;
$function$;
revoke all on function public.record_production_label_prints(uuid,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.record_production_label_prints(uuid,jsonb,uuid,text) to service_role;

commit;

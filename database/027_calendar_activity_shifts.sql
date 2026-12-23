begin;

-- 027: uma atividade do calendário (feriado, parada, manutenção...) que tira dias
-- ou capacidade adia a produção já iniciada e replaneja a fila aprovada, tudo na
-- mesma transação. Antes, a atividade era gravada primeiro e a reconstrução do
-- calendário falhava (ou passava por cima da preparação), deixando o calendário
-- e a programação divergentes.
--
-- A Edge Function calendar-admin calcula as novas datas com as mesmas regras do
-- simulador e envia: a atividade, os dias do calendário, o adiamento de cada
-- unidade iniciada e o plano da fila que ainda não começou. Esta função confere a
-- revisão do Planejamento, aplica tudo em ordem compatível com os gatilhos de
-- capacidade e de etapas e não altera etapas concluídas.

create or replace function public.apply_calendar_activity(
  p_org_id uuid,
  p_expected_revision bigint,
  p_activity jsonb,
  p_calendar_days jsonb,
  p_unit_shifts jsonb,
  p_plans jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_revision bigint;
  v_mode text := p_activity->>'mode';
  v_activity_id uuid;
  v_record jsonb := p_activity->'record';
  v_saved public.calendar_exceptions;
  v_shift jsonb;
  v_step jsonb;
  v_unit public.production_orders;
  v_old_step public.production_order_steps;
  v_cure_step public.production_order_steps;
  v_cure jsonb;
  v_kind text;
  v_cast_date date;
  v_finish_date date;
  v_adjustment integer;
  v_shift_order_ids uuid[] := '{}'::uuid[];
  v_keep_order_ids uuid[] := '{}'::uuid[];
  v_protected_order_ids uuid[];
  v_moved_unit_ids uuid[] := '{}'::uuid[];
  v_touch_items uuid[] := '{}'::uuid[];
  v_touch_dates date[] := '{}'::date[];
  v_plan jsonb;
  v_order_id uuid;
  v_queue jsonb := '[]'::jsonb;
  v_scheduled integer := 0;
begin
  if v_mode is null or v_mode not in ('save', 'delete') then
    raise exception 'Atividade do calendário inválida.' using errcode = '22023';
  end if;
  begin
    v_activity_id := nullif(p_activity->>'id', '')::uuid;
  exception when invalid_text_representation then
    raise exception 'Atividade do calendário inválida.' using errcode = '22023';
  end;
  if v_activity_id is null then
    raise exception 'Atividade do calendário inválida.' using errcode = '22023';
  end if;
  if p_calendar_days is null or pg_catalog.jsonb_typeof(p_calendar_days) <> 'array'
    or pg_catalog.jsonb_array_length(p_calendar_days) > 20000 then
    raise exception 'O calendário enviado é inválido.' using errcode = '22023';
  end if;
  if p_unit_shifts is null or pg_catalog.jsonb_typeof(p_unit_shifts) <> 'array'
    or pg_catalog.jsonb_array_length(p_unit_shifts) > 10000 then
    raise exception 'O adiamento enviado é inválido.' using errcode = '22023';
  end if;
  if p_plans is null or pg_catalog.jsonb_typeof(p_plans) <> 'array'
    or pg_catalog.jsonb_array_length(p_plans) > 30 then
    raise exception 'A fila replanejada aceita até 30 pedidos.' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_to_recordset(p_calendar_days)
      as d(date date, is_working boolean, capacity_minutes integer, source text)
    where d.date is null or d.is_working is null or coalesce(d.capacity_minutes, -1) < 0
      or coalesce(d.source, '') not in ('regra', 'excecao', 'manual')
  ) or (
    select pg_catalog.count(*) <> pg_catalog.count(distinct d.date)
    from pg_catalog.jsonb_to_recordset(p_calendar_days) as d(date date)
  ) then
    raise exception 'O calendário contém um dia inválido.' using errcode = '22023';
  end if;

  -- Mesma ordem de bloqueios da confirmação da fila: fábrica antes das linhas.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0)
  );
  select r.revision into v_revision
  from public.factory_plan_revisions r
  where r.organization_id = p_org_id
  for update;
  if v_revision is null then raise exception 'Unidade sem revisão de Planejamento.' using errcode = '23503'; end if;
  if v_revision <> p_expected_revision then
    raise exception 'Os dados mudaram enquanto a atividade era calculada; tente novamente.' using errcode = '40001';
  end if;

  -- 1. A atividade.
  if v_mode = 'save' then
    if pg_catalog.jsonb_typeof(v_record) is distinct from 'object' then
      raise exception 'Atividade do calendário inválida.' using errcode = '22023';
    end if;
    insert into public.calendar_exceptions (
      id, organization_id, name, kind, start_date, end_date,
      is_working, capacity_minutes, priority, notes, is_active
    ) values (
      v_activity_id, p_org_id, v_record->>'name', (v_record->>'kind')::public.calendar_exception_kind,
      (v_record->>'start_date')::date, (v_record->>'end_date')::date,
      (v_record->>'is_working')::boolean, nullif(v_record->>'capacity_minutes', '')::integer,
      (v_record->>'priority')::smallint, nullif(v_record->>'notes', ''), true
    )
    on conflict (id) do update set
      name = excluded.name, kind = excluded.kind,
      start_date = excluded.start_date, end_date = excluded.end_date,
      is_working = excluded.is_working, capacity_minutes = excluded.capacity_minutes,
      priority = excluded.priority, notes = excluded.notes,
      is_active = true, updated_at = pg_catalog.now()
      where public.calendar_exceptions.organization_id = p_org_id
    returning * into v_saved;
  else
    update public.calendar_exceptions e set is_active = false, updated_at = pg_catalog.now()
    where e.organization_id = p_org_id and e.id = v_activity_id
    returning * into v_saved;
  end if;
  if v_saved.id is null then
    raise exception 'Atividade não encontrada.' using errcode = 'P0002';
  end if;

  select coalesce(pg_catalog.array_agg(distinct (shift_row.value->>'orderId')::uuid), '{}'::uuid[])
  into v_shift_order_ids
  from pg_catalog.jsonb_array_elements(p_unit_shifts) shift_row(value);
  -- Sem a simulação da fila, a Edge Function adia as peças de todos os pedidos
  -- aprovados em vez de replanejá-los; esses pedidos não são liberados.
  if pg_catalog.jsonb_typeof(p_activity->'keepOrderIds') = 'array' then
    select coalesce(pg_catalog.array_agg(keep_row.value::uuid), '{}'::uuid[]) into v_keep_order_ids
    from pg_catalog.jsonb_array_elements_text(p_activity->'keepOrderIds') keep_row(value);
  end if;
  if pg_catalog.cardinality(v_keep_order_ids) > 0 and pg_catalog.jsonb_array_length(p_plans) > 0 then
    raise exception 'A fila mantida não pode ser replanejada na mesma gravação.' using errcode = '22023';
  end if;
  v_protected_order_ids := v_shift_order_ids || v_keep_order_ids;

  -- 2. Libera a fila que ainda não começou, como na confirmação do Planejamento.
  -- Ela volta no passo 10 com o plano recalculado sobre o calendário novo. Pedido
  -- em produção fica de fora, como no simulador, que o trata como carga fixa.
  delete from public.allocations a using public.production_orders po
  where a.production_order_id = po.id and a.organization_id = p_org_id
    and po.organization_id = p_org_id and a.status = 'planned' and po.status = 'planned'
    and not (po.order_id = any(v_protected_order_ids))
    and not exists (select 1 from public.orders o where o.organization_id = p_org_id
      and o.id = po.order_id and o.status = 'em_producao')
    and not public.factory_order_has_started_production(p_org_id, po.order_id);
  delete from public.production_orders po
  where po.organization_id = p_org_id and po.status = 'planned'
    and not (po.order_id = any(v_protected_order_ids))
    and not exists (select 1 from public.orders o where o.organization_id = p_org_id
      and o.id = po.order_id and o.status = 'em_producao')
    and not public.factory_order_has_started_production(p_org_id, po.order_id);
  delete from public.production_schedules ps
  where ps.organization_id = p_org_id and ps.status = 'planned'
    and not (ps.order_id = any(v_protected_order_ids))
    and not exists (select 1 from public.orders o where o.organization_id = p_org_id
      and o.id = ps.order_id and o.status = 'em_producao')
    and not public.factory_order_has_started_production(p_org_id, ps.order_id);
  update public.orders o set planned_start_date = null, planned_end_date = null, forecast_end_date = null
  where o.organization_id = p_org_id
    and o.is_active and o.status in ('orcamento', 'aprovado', 'atrasado')
    and not (o.id = any(v_protected_order_ids))
    and not public.factory_order_has_started_production(p_org_id, o.id);

  -- 3. Primeiro só os dias que ganham capacidade: as cargas podem ir para eles.
  insert into public.calendar_days (
    organization_id, date, is_working, capacity_minutes, source, exception_id, note, generated_at
  )
  select p_org_id, d.date, d.is_working, d.capacity_minutes, d.source, d.exception_id, d.note, pg_catalog.now()
  from pg_catalog.jsonb_to_recordset(p_calendar_days)
    as d(date date, is_working boolean, capacity_minutes integer, source text, exception_id uuid, note text)
  left join public.calendar_days current_day
    on current_day.organization_id = p_org_id and current_day.date = d.date
  where current_day.date is null
    or (d.is_working and d.capacity_minutes > 0
      and (not current_day.is_working or d.capacity_minutes >= current_day.capacity_minutes))
  on conflict (organization_id, date) do update set
    is_working = excluded.is_working, capacity_minutes = excluded.capacity_minutes,
    source = excluded.source, exception_id = excluded.exception_id,
    note = excluded.note, generated_at = excluded.generated_at;

  -- 4. Novas datas das unidades iniciadas e saída das cargas dos dias antigos.
  for v_shift in select value from pg_catalog.jsonb_array_elements(p_unit_shifts) loop
    select po.* into v_unit from public.production_orders po
    where po.organization_id = p_org_id and po.id = nullif(v_shift->>'unitId', '')::uuid
    for update;
    if not found or v_unit.order_id is distinct from nullif(v_shift->>'orderId', '')::uuid then
      raise exception 'Unidade do adiamento não encontrada.' using errcode = '23503';
    end if;
    if v_unit.status in ('cancelled', 'scrapped', 'done', 'pronta') then
      raise exception 'Unidade concluída ou cancelada não pode ser adiada.' using errcode = '23514';
    end if;
    if not (v_unit.order_id = any(v_keep_order_ids))
      and not public.factory_order_has_started_production(p_org_id, v_unit.order_id)
      and not exists (select 1 from public.orders o where o.organization_id = p_org_id
        and o.id = v_unit.order_id and o.status = 'em_producao') then
      raise exception 'Somente pedidos com produção iniciada são adiados; os demais são replanejados.' using errcode = '23514';
    end if;
    v_cast_date := (v_shift->>'castDate')::date;
    v_finish_date := (v_shift->>'finishDate')::date;
    if v_cast_date is null or v_finish_date is null
      or v_cast_date < v_unit.planned_cast_date or v_finish_date < v_unit.planned_finish_date then
      raise exception 'O adiamento não pode antecipar etapas da produção.' using errcode = '23514';
    end if;
    if v_cast_date <> v_unit.planned_cast_date and exists (
      select 1 from public.production_order_steps s
      where s.organization_id = p_org_id and s.production_order_id = v_unit.id
        and s.step_kind = 'concretagem' and s.status = 'done'
    ) then
      raise exception 'Uma concretagem concluída não muda de dia.' using errcode = '23514';
    end if;

    if v_cast_date <> v_unit.planned_cast_date then
      update public.production_schedules ps set
        planned_quantity = ps.planned_quantity - 1,
        planned_minutes = greatest(1, ps.planned_minutes - greatest(v_unit.production_minutes_snapshot, 0))
      where ps.organization_id = p_org_id and ps.order_item_id = v_unit.order_item_id
        and ps.work_date = v_unit.planned_cast_date and ps.planned_quantity > 1;
      if not found then
        delete from public.production_schedules ps
        where ps.organization_id = p_org_id and ps.order_item_id = v_unit.order_item_id
          and ps.work_date = v_unit.planned_cast_date;
      end if;
      v_moved_unit_ids := v_moved_unit_ids || v_unit.id;
      v_touch_items := v_touch_items || v_unit.order_item_id || v_unit.order_item_id;
      v_touch_dates := v_touch_dates || v_unit.planned_cast_date || v_cast_date;
    end if;

    select coalesce(sum(da.impact_days), 0)::integer into v_adjustment
    from public.delay_adjustments da
    where da.organization_id = p_org_id and da.order_id = v_unit.order_id;
    update public.production_orders po set
      planned_cast_date = v_cast_date,
      planned_cure_start_date = coalesce((v_shift->>'cureStartDate')::date, v_cast_date + 1),
      planned_cure_end_date = coalesce((v_shift->>'cureEndDate')::date, v_cast_date + po.curing_days),
      planned_finish_date = v_finish_date,
      planned_end_date = v_finish_date,
      forecast_end_date = v_finish_date + v_adjustment
    where po.organization_id = p_org_id and po.id = v_unit.id;
  end loop;

  -- 5. Cargas nos dias novos, depois de liberar os antigos.
  insert into public.production_schedules (
    organization_id, order_id, order_item_id, piece_type_id,
    work_date, planned_quantity, planned_minutes, status
  )
  select p_org_id, po.order_id, po.order_item_id, oi.piece_type_id,
    po.planned_cast_date, pg_catalog.count(*)::integer,
    greatest(1, sum(po.production_minutes_snapshot))::integer, 'planned'
  from public.production_orders po
  join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
  where po.organization_id = p_org_id and po.id = any(v_moved_unit_ids)
  group by po.order_id, po.order_item_id, oi.piece_type_id, po.planned_cast_date
  order by po.planned_cast_date
  on conflict (order_item_id, work_date) do update set
    -- Uma programação cancelada no mesmo dia volta a valer só com as peças adiadas.
    planned_quantity = case when public.production_schedules.status::text = 'cancelled' then excluded.planned_quantity
      else public.production_schedules.planned_quantity + excluded.planned_quantity end,
    planned_minutes = case when public.production_schedules.status::text = 'cancelled' then excluded.planned_minutes
      else public.production_schedules.planned_minutes + excluded.planned_minutes end,
    actual_quantity = case when public.production_schedules.status::text = 'cancelled' then 0
      else public.production_schedules.actual_quantity end,
    status = case when public.production_schedules.status::text = 'cancelled' then 'planned'::public.production_schedule_status
      else public.production_schedules.status end;
  -- A programação fica em andamento enquanto alguma unidade daquele dia já começou.
  update public.production_schedules ps set status = case when exists (
      select 1 from public.production_orders po join public.production_order_steps s
        on s.production_order_id = po.id and s.organization_id = po.organization_id
      where po.organization_id = p_org_id and po.order_item_id = ps.order_item_id
        and po.planned_cast_date = ps.work_date and po.status not in ('cancelled', 'scrapped')
        and (s.status in ('done', 'in_progress') or s.actual_start_at is not null)
    ) then 'in_progress'::public.production_schedule_status else 'planned'::public.production_schedule_status end
  where ps.organization_id = p_org_id and ps.status::text <> 'cancelled'
    and exists (select 1 from unnest(v_touch_items, v_touch_dates) as touched(item_id, work_date)
      where touched.item_id = ps.order_item_id and touched.work_date = ps.work_date);

  -- 6. Agora o calendário inteiro: os dias que perdem capacidade já estão livres.
  insert into public.calendar_days (
    organization_id, date, is_working, capacity_minutes, source, exception_id, note, generated_at
  )
  select p_org_id, d.date, d.is_working, d.capacity_minutes, d.source, d.exception_id, d.note, pg_catalog.now()
  from pg_catalog.jsonb_to_recordset(p_calendar_days)
    as d(date date, is_working boolean, capacity_minutes integer, source text, exception_id uuid, note text)
  on conflict (organization_id, date) do update set
    is_working = excluded.is_working, capacity_minutes = excluded.capacity_minutes,
    source = excluded.source, exception_id = excluded.exception_id,
    note = excluded.note, generated_at = excluded.generated_at;

  -- 7. Etapas. A cura sai e volta com o mesmo id porque precisa começar no fim
  -- da concretagem nova; as demais são atualizadas da última para a primeira.
  for v_shift in select value from pg_catalog.jsonb_array_elements(p_unit_shifts) loop
    if pg_catalog.jsonb_typeof(v_shift->'steps') is distinct from 'array' then
      raise exception 'O adiamento enviado é inválido.' using errcode = '22023';
    end if;
    for v_step in select value from pg_catalog.jsonb_array_elements(v_shift->'steps') loop
      select s.* into v_old_step from public.production_order_steps s
      where s.organization_id = p_org_id and s.id = nullif(v_step->>'id', '')::uuid
      for update;
      if not found or v_old_step.production_order_id <> (v_shift->>'unitId')::uuid
        or v_old_step.step_kind is distinct from v_step->>'stepKind' then
        raise exception 'Etapa do adiamento não encontrada.' using errcode = '23503';
      end if;
      if v_old_step.status in ('done', 'cancelled') then
        raise exception 'Etapa concluída não pode ser adiada.' using errcode = '23514';
      end if;
      if v_old_step.planned_start_at is not null
        and (v_step->>'plannedStartAt')::timestamptz < v_old_step.planned_start_at then
        raise exception 'O adiamento não pode antecipar etapas da produção.' using errcode = '23514';
      end if;
    end loop;

    v_cure := null;
    select step_row.value into v_cure from pg_catalog.jsonb_array_elements(v_shift->'steps') step_row(value)
    where step_row.value->>'stepKind' = 'cura';
    if v_cure is not null then
      select s.* into v_cure_step from public.production_order_steps s
      where s.organization_id = p_org_id and s.id = (v_cure->>'id')::uuid;
      delete from public.production_order_steps s
      where s.organization_id = p_org_id and s.id = v_cure_step.id;
    end if;
    foreach v_kind in array array['acabamento', 'concretagem'] loop
      select step_row.value into v_step from pg_catalog.jsonb_array_elements(v_shift->'steps') step_row(value)
      where step_row.value->>'stepKind' = v_kind;
      if found and v_step is not null then
        update public.production_order_steps s set
          planned_start_at = (v_step->>'plannedStartAt')::timestamptz,
          planned_end_at = (v_step->>'plannedEndAt')::timestamptz,
          duration_minutes = nullif(v_step->>'durationMinutes', '')::integer
        where s.organization_id = p_org_id and s.id = (v_step->>'id')::uuid;
      end if;
      v_step := null;
    end loop;
    if v_cure is not null then
      insert into public.production_order_steps (
        id, organization_id, production_order_id, step_kind, sequence, duration_minutes,
        planned_start_at, planned_end_at, actual_start_at, actual_end_at, status, notes, created_at
      ) values (
        v_cure_step.id, p_org_id, v_cure_step.production_order_id, 'cura', v_cure_step.sequence,
        nullif(v_cure->>'durationMinutes', '')::integer,
        (v_cure->>'plannedStartAt')::timestamptz, (v_cure->>'plannedEndAt')::timestamptz,
        v_cure_step.actual_start_at, v_cure_step.actual_end_at, v_cure_step.status,
        v_cure_step.notes, v_cure_step.created_at
      );
    end if;
    select step_row.value into v_step from pg_catalog.jsonb_array_elements(v_shift->'steps') step_row(value)
    where step_row.value->>'stepKind' = 'preparacao';
    if v_step is not null then
      update public.production_order_steps s set
        planned_start_at = (v_step->>'plannedStartAt')::timestamptz,
        planned_end_at = (v_step->>'plannedEndAt')::timestamptz
      where s.organization_id = p_org_id and s.id = (v_step->>'id')::uuid;
    end if;
    v_step := null;
  end loop;

  -- 8. Novo fim dos pedidos adiados.
  update public.orders o set
    planned_end_date = ends.planned_end,
    forecast_end_date = ends.planned_end + coalesce((
      select sum(da.impact_days) from public.delay_adjustments da
      where da.organization_id = p_org_id and da.order_id = o.id
    ), 0)::integer
  from (
    select po.order_id, max(po.planned_end_date) as planned_end
    from public.production_orders po
    where po.organization_id = p_org_id and po.order_id = any(v_shift_order_ids)
      and po.status not in ('cancelled', 'scrapped')
    group by po.order_id
  ) ends
  where o.organization_id = p_org_id and o.id = ends.order_id;

  -- 9. Histórico.
  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (
    p_org_id, 'calendar_exceptions', v_activity_id,
    case when v_mode = 'save' then 'calendar_activity_applied' else 'calendar_activity_removed' end,
    'acesso-publico',
    pg_catalog.jsonb_build_object('activity', pg_catalog.to_jsonb(v_saved), 'unitShifts', p_unit_shifts,
      'keptOrderIds', pg_catalog.to_jsonb(v_keep_order_ids),
      'replannedOrderIds', (select coalesce(pg_catalog.jsonb_agg(plan_row.value->'orderId'), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_plans) plan_row(value)))
  );

  -- 10. Fila que ainda não começou, recalculada sobre o calendário novo.
  for v_plan in select value from pg_catalog.jsonb_array_elements(p_plans) loop
    v_order_id := nullif(v_plan->>'orderId', '')::uuid;
    if v_order_id is null or pg_catalog.jsonb_typeof(v_plan->'plan') is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_plan->'plan'->'units') is distinct from 'array' then
      raise exception 'Cada pedido precisa conter um plano com uma lista de unidades.' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.orders o
      where o.id = v_order_id and o.organization_id = p_org_id and o.is_active
        and o.status in ('aprovado', 'em_producao', 'atrasado')
    ) then raise exception 'Um pedido da fila está encerrado ou não existe.' using errcode = '23503'; end if;
    if v_order_id = any(v_protected_order_ids) or public.factory_order_has_started_production(p_org_id, v_order_id) then
      raise exception 'Pedido com produção iniciada não pode ser replanejado.' using errcode = '40001';
    end if;
  end loop;
  select public.commit_planning_queue(p_org_id, p_plans) into v_queue;
  for v_plan in select value from pg_catalog.jsonb_array_elements(p_plans) loop
    v_order_id := (v_plan->>'orderId')::uuid;
    update public.orders o set
      planned_start_date = nullif(v_plan->'plan'->>'effectiveStartDate', '')::date,
      planned_end_date = nullif(v_plan->'plan'->>'plannedEndDate', '')::date,
      forecast_end_date = nullif(v_plan->'plan'->>'forecastEndDate', '')::date
    where o.organization_id = p_org_id and o.id = v_order_id;
    v_scheduled := v_scheduled + pg_catalog.jsonb_array_length(v_plan->'plan'->'units');
  end loop;

  select r.revision into v_revision
  from public.factory_plan_revisions r where r.organization_id = p_org_id;
  return pg_catalog.jsonb_build_object(
    'activity', pg_catalog.to_jsonb(v_saved),
    'shiftedUnitCount', pg_catalog.jsonb_array_length(p_unit_shifts),
    'shiftedOrderIds', pg_catalog.to_jsonb(v_shift_order_ids),
    'replannedOrderCount', pg_catalog.jsonb_array_length(p_plans),
    'scheduledUnitCount', v_scheduled,
    'revision', v_revision,
    'orders', v_queue
  );
end;
$function$;

revoke all on function public.apply_calendar_activity(uuid, bigint, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_calendar_activity(uuid, bigint, jsonb, jsonb, jsonb, jsonb)
  to service_role;

commit;

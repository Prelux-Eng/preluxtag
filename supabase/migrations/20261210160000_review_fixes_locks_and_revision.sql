begin;

-- Correções da revisão de 10/12/2026, sobre 20261210122725_piece_capacity_planning.
--
-- 1. validate_production_order_step usa o horário de início da versão de
--    Engenharia (a mesma fonte do simulador), não a constante casting_start_hour;
--    e não revalida o plano quando só o status/execução da etapa muda.
-- 2. touch_factory_plan_revision ignora UPDATEs sem mudança real. Antes, a
--    reconstrução do calendário a cada abertura do Planejamento incrementava a
--    revisão e fazia confirmações concorrentes falharem com 409.
-- 3. withdraw_production_unit e delete_order_with_history pegam a trava advisory
--    antes da linha de factory_plan_revisions, na mesma ordem do commit do
--    plano, eliminando o deadlock entre retirada/exclusão e confirmação.

CREATE OR REPLACE FUNCTION public.validate_production_order_step()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_timezone text;
  v_shift_constant numeric;
  v_shift_start time;
  v_step_date date;
  v_cast_date date;
  v_curing_days integer;
  v_production_minutes integer;
  v_capacity integer;
  v_legacy_duration integer;
  v_prep_first date;
  v_prep_last date;
  v_prep_count integer;
  v_preparation_days integer;
  v_cast_end timestamptz;
  v_daily_step boolean := false;
  v_legacy_full_shift boolean := false;
  v_version_start time;
begin
  -- Mudanças só de status/execução não replanejam a etapa: o plano foi validado
  -- quando gravado, e o calendário ou a Engenharia podem ter mudado depois.
  if tg_op = 'UPDATE'
    and old.status <> 'cancelled'
    and new.step_kind is not distinct from old.step_kind
    and new.production_order_id is not distinct from old.production_order_id
    and new.planned_start_at is not distinct from old.planned_start_at
    and new.planned_end_at is not distinct from old.planned_end_at
    and new.duration_minutes is not distinct from old.duration_minutes then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext(new.production_order_id::text)::bigint);

  select o.timezone into v_timezone
  from public.organizations o where o.id = new.organization_id;
  select coalesce(cc.numeric_value, 8) into v_shift_constant
  from public.calculation_constants cc
  where cc.organization_id = new.organization_id
    and cc.constant_key = 'casting_start_hour' and cc.unit = 'h';
  v_shift_constant := coalesce(v_shift_constant, 8);
  v_shift_start := make_time(
    floor(v_shift_constant)::integer,
    round((v_shift_constant - floor(v_shift_constant)) * 60)::integer,
    0
  );
  select po.planned_cast_date, po.curing_days, po.production_minutes_snapshot
  into v_cast_date, v_curing_days, v_production_minutes
  from public.production_orders po
  where po.organization_id = new.organization_id and po.id = new.production_order_id;

  -- Mesma fonte do simulador: versão de Engenharia do pedido ou, sem vínculo,
  -- a versão atual. A constante casting_start_hour fica só como último recurso.
  select e.preparation_workdays, e.casting_start_time into v_preparation_days, v_version_start
  from public.production_orders po join public.orders o on o.id=po.order_id and o.organization_id=po.organization_id
  left join public.engineering_parameter_versions e on e.id=o.engineering_parameter_version_id and e.organization_id=o.organization_id
  where po.id=new.production_order_id and po.organization_id=new.organization_id;
  if v_preparation_days is null then
    select e.preparation_workdays, e.casting_start_time into v_preparation_days, v_version_start
    from public.engineering_parameter_versions e
    where e.organization_id=new.organization_id order by e.version_number desc limit 1;
  end if;
  v_preparation_days := coalesce(v_preparation_days,5);
  v_shift_start := coalesce(v_version_start, v_shift_start);
  if new.step_kind = 'preparacao' and new.status <> 'cancelled' then
    if new.duration_minutes is not null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A preparação precisa de horários exatos e não recebe duração em minutos.';
    end if;
    v_step_date := (new.planned_start_at at time zone v_timezone)::date;
    select min(days.date), max(days.date), count(*)::integer
    into v_prep_first, v_prep_last, v_prep_count
    from (
      select cd.date
      from public.calendar_days cd
      where cd.organization_id = new.organization_id
        and cd.date between (new.planned_start_at at time zone v_timezone)::date
          and (new.planned_end_at at time zone v_timezone)::date
        and cd.is_working = true and cd.capacity_minutes > 0
      order by cd.date desc
      limit v_preparation_days
    ) days;
    if v_prep_count <> v_preparation_days or v_prep_last >= v_cast_date or v_step_date <> v_prep_first
      or (new.planned_end_at at time zone v_timezone)::date <> v_prep_last then
      raise exception 'A preparação precisa cobrir os % dias úteis imediatamente anteriores à concretagem.', v_preparation_days;
    end if;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_prep_first
      and cd.is_working and cd.capacity_minutes > 0;
    if (new.planned_start_at at time zone v_timezone)::time <> v_shift_start
      or new.planned_start_at <> timezone(v_timezone, v_prep_first + v_shift_start) then
      raise exception 'A preparação deve começar no início do turno do primeiro dia útil.';
    end if;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_prep_last
      and cd.is_working and cd.capacity_minutes > 0;
    if new.planned_end_at <> timezone(v_timezone, v_prep_last + v_shift_start)
      + make_interval(mins => v_capacity) then
      raise exception 'A preparação deve terminar no fim do turno do último dia útil.';
    end if;
  end if;

  if new.step_kind = 'concretagem' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A concretagem precisa de duração e horários planejados exatos.';
    end if;
    v_step_date := (new.planned_start_at at time zone v_timezone)::date;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_step_date
      and cd.is_working = true and cd.capacity_minutes > 0;
    v_daily_step := v_capacity is not null
      and v_production_minutes > 0
      and new.duration_minutes = v_production_minutes
      and new.duration_minutes <= v_capacity
      and (new.planned_start_at at time zone v_timezone)::time = v_shift_start
      and v_step_date = v_cast_date;
    v_legacy_full_shift := v_capacity is not null
      and new.duration_minutes = v_capacity
      and (new.planned_start_at at time zone v_timezone)::time = v_shift_start
      and v_step_date = v_cast_date;
    if not v_daily_step and not v_legacy_full_shift then
      select cc.numeric_value::integer into v_legacy_duration
      from public.calculation_constants cc
      where cc.organization_id = new.organization_id
        and cc.constant_key = 'casting_duration_minutes' and cc.unit = 'min';
      if v_legacy_duration is null or new.duration_minutes <> v_legacy_duration then
        raise exception 'A concretagem deve usar os minutos do tipo de peça dentro da capacidade do turno.';
      end if;
    end if;
  end if;

  if new.step_kind = 'cura' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A cura precisa de duração e horários planejados exatos.';
    end if;
    v_daily_step := new.duration_minutes = v_curing_days * 1440;
    if not v_daily_step then
      select (cc.numeric_value * 60)::integer into v_legacy_duration
      from public.calculation_constants cc
      where cc.organization_id = new.organization_id
        and cc.constant_key = 'curing_duration_hours' and cc.unit = 'h';
      if v_legacy_duration is null or new.duration_minutes <> v_legacy_duration then
        raise exception 'A cura deve respeitar os dias corridos do tipo de peça ou a duração histórica.';
      end if;
    else
      select cast_step.planned_end_at into v_cast_end
      from public.production_order_steps cast_step
      where cast_step.organization_id = new.organization_id
        and cast_step.production_order_id = new.production_order_id
        and cast_step.step_kind = 'concretagem';
      if v_cast_end is null or new.planned_start_at <> v_cast_end then
        raise exception 'A cura deve começar assim que a concretagem terminar.';
      end if;
    end if;
  end if;

  if new.step_kind = 'acabamento' and new.planned_start_at is not null
    and new.status <> 'cancelled' then
    if new.duration_minutes is null then
      raise exception 'O acabamento planejado precisa registrar a capacidade do turno.';
    end if;
    v_step_date := (new.planned_start_at at time zone v_timezone)::date;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_step_date
      and cd.is_working = true and cd.capacity_minutes > 0;
    if v_capacity is null or new.duration_minutes <> v_capacity
      or (new.planned_start_at at time zone v_timezone)::time <> v_shift_start then
      raise exception 'O acabamento precisa ocupar um turno útil do calendário.';
    end if;
  end if;

  if new.duration_minutes is not null and new.planned_start_at is not null and new.planned_end_at is not null
    and extract(epoch from (new.planned_end_at - new.planned_start_at)) / 60 <> new.duration_minutes then
    raise exception 'Os horários planejados precisam corresponder à duração informada em minutos.';
  end if;
  if new.planned_start_at is not null and exists (
    select 1 from public.production_order_steps other_step
    where other_step.organization_id = new.organization_id
      and other_step.production_order_id = new.production_order_id
      and other_step.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and other_step.planned_start_at is not null and other_step.planned_end_at is not null
      and new.planned_start_at < other_step.planned_end_at
      and new.planned_end_at > other_step.planned_start_at
  ) then
    raise exception 'As etapas planejadas da mesma peça não podem se sobrepor.';
  end if;
  return new;
end;
$function$;

create or replace function public.touch_factory_plan_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_old jsonb;
  v_new jsonb;
  v_org_id uuid;
begin
  if tg_op = 'UPDATE' and tg_table_name = 'mold_catalog'
    and (pg_catalog.to_jsonb(old) - 'updated_at') = (pg_catalog.to_jsonb(new) - 'updated_at') then
    return new;
  end if;
  if tg_table_name = 'mold_catalog' then
    for v_org_id in select o.id from public.organizations o loop
      perform public.bump_factory_plan_revision(v_org_id);
    end loop;
  else
    if tg_op <> 'INSERT' then v_old := pg_catalog.to_jsonb(old); end if;
    if tg_op <> 'DELETE' then v_new := pg_catalog.to_jsonb(new); end if;
    -- Upsert idêntico (ex.: reconstrução do calendário) não é mudança de plano.
    if tg_op = 'UPDATE'
      and (v_old - 'generated_at' - 'updated_at') = (v_new - 'generated_at' - 'updated_at') then
      return new;
    end if;

    if tg_table_name = 'organizations' then
      v_org_id := coalesce((v_new->>'id')::uuid, (v_old->>'id')::uuid);
    else
      v_org_id := coalesce((v_new->>'organization_id')::uuid, (v_old->>'organization_id')::uuid);
    end if;
    perform public.bump_factory_plan_revision(v_org_id);

    if tg_op = 'UPDATE' and tg_table_name <> 'organizations'
      and (v_old->>'organization_id') is distinct from (v_new->>'organization_id') then
      perform public.bump_factory_plan_revision((v_old->>'organization_id')::uuid);
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.withdraw_production_unit(p_org_id uuid, p_unit_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_unit public.production_orders;
  v_item public.order_items;
  v_order public.orders;
  v_section_item public.project_section_items;
  v_section_count integer := 0;
  v_default_section_id uuid;
  v_schedule public.production_schedules;
  v_cast_done boolean := false;
  v_snapshot jsonb;
  v_item_removed boolean := false;
  v_remaining integer;
begin
  -- A mesma revisão é bloqueada pelo commit do Planejamento. Assim a retirada
  -- não atravessa uma confirmação de cenário feita ao mesmo tempo.
  -- Mesma ordem do commit_factory_simulation: advisory primeiro, depois a linha.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0)
  );
  perform 1 from public.factory_plan_revisions r
    where r.organization_id = p_org_id for update;
  if not found then
    raise exception 'Unidade de Planejamento não inicializada.' using errcode = '23503';
  end if;
  select * into v_unit from public.production_orders po
    where po.organization_id = p_org_id and po.id = p_unit_id;
  if not found then raise exception 'Unidade de peça não encontrada.' using errcode = 'P0002'; end if;
  select * into v_order from public.orders o
    where o.organization_id = p_org_id and o.id = v_unit.order_id for update;
  select * into v_item from public.order_items oi
    where oi.organization_id = p_org_id and oi.id = v_unit.order_item_id for update;
  select * into v_unit from public.production_orders po
    where po.organization_id = p_org_id and po.id = p_unit_id for update;
  if v_order.id is null or v_item.id is null or v_unit.id is null
    or v_item.order_id <> v_order.id then
    raise exception 'Pedido, item ou unidade não está mais disponível.' using errcode = 'P0002';
  end if;
  if v_unit.status not in ('planned', 'in_progress')
    or v_order.status in ('concluido', 'entregue', 'cancelado')
    or exists (select 1 from public.production_labels l
      where l.organization_id = p_org_id and l.production_order_id = p_unit_id) then
    raise exception 'Somente uma unidade planejada ou em produção, sem etiqueta, pode ser retirada.' using errcode = '23514';
  end if;
  if exists (select 1 from public.stock_reservations sr
      where sr.organization_id = p_org_id and sr.order_item_id = v_item.id)
    or exists (select 1 from public.stock_movements sm
      where sm.organization_id = p_org_id and sm.order_id = v_order.id
        and sm.piece_type_id = v_item.piece_type_id) then
    raise exception 'Este item tem movimentação ou reserva de estoque. Ajuste o estoque antes de retirar a unidade.' using errcode = '23514';
  end if;
  if v_item.quantity = 1 and (select count(*) from public.production_orders po
      where po.organization_id = p_org_id and po.order_item_id = v_item.id
        and po.status <> 'cancelled') <> 1 then
    raise exception 'A última unidade só pode ser retirada quando não há outra unidade ativa no item.' using errcode = '23514';
  end if;
  if v_item.quantity = 1 and exists (select 1 from public.production_labels l
    join public.production_orders po on po.id = l.production_order_id
    where po.organization_id = p_org_id and po.order_item_id = v_item.id) then
    raise exception 'Um item com etiqueta gerada não pode ser retirado.' using errcode = '23514';
  end if;

  select count(*), (array_agg(psi.section_id))[1] into v_section_count, v_default_section_id
  from public.project_section_items psi
  join public.project_sections ps on ps.id = psi.section_id and ps.organization_id = psi.organization_id
  join public.engineering_projects ep on ep.id = ps.project_id and ep.organization_id = ps.organization_id
  where psi.organization_id = p_org_id and psi.order_item_id = v_item.id
    and ep.order_id = v_order.id;
  if v_item.quantity > 1 then
    if v_section_count > 1 and p_section_id is null then
      raise exception 'Escolha a seção do projeto cuja quantidade será reduzida.' using errcode = '22023';
    end if;
    if v_section_count > 0 then
      select * into v_section_item from public.project_section_items psi
      where psi.organization_id = p_org_id and psi.order_item_id = v_item.id
        and psi.section_id = coalesce(p_section_id, v_default_section_id) for update;
      if not found then raise exception 'A seção escolhida não contém este item.' using errcode = '22023'; end if;
    elsif p_section_id is not null then
      raise exception 'Este item não está distribuído na seção escolhida.' using errcode = '22023';
    end if;
  end if;

  select exists (select 1 from public.production_order_steps s
    where s.organization_id = p_org_id and s.production_order_id = p_unit_id
      and s.step_kind = 'concretagem' and s.status = 'done') into v_cast_done;
  -- A preparação é do grupo. Se a unidade que a carrega sair, transfere o
  -- registro para a próxima unidade do mesmo grupo antes da retirada/cascata.
  declare
    v_preparation_id uuid;
    v_target_unit uuid;
  begin
    select s.id into v_preparation_id from public.production_order_steps s
    where s.organization_id=p_org_id and s.production_order_id=p_unit_id and s.step_kind='preparacao';
    if v_preparation_id is not null and v_unit.preparation_group_key is not null then
      select po.id into v_target_unit from public.production_orders po
      where po.organization_id=p_org_id and po.order_id=v_unit.order_id and po.id<>p_unit_id
        and po.preparation_group_key=v_unit.preparation_group_key and po.status not in ('cancelled','scrapped')
      order by po.unit_sequence,po.id limit 1 for update;
      if v_target_unit is not null then
        update public.production_order_steps set sequence=sequence+100 where organization_id=p_org_id and production_order_id=v_target_unit;
        update public.production_order_steps set sequence=sequence-99 where organization_id=p_org_id and production_order_id=v_target_unit;
        update public.production_order_steps set production_order_id=v_target_unit,sequence=1
          where organization_id=p_org_id and id=v_preparation_id;
      end if;
    end if;
  end;
  -- A auditoria registra o estado anterior. Na retirada do último item ela
  -- inclui todos os registros que serão apagados por cascata.
  select pg_catalog.jsonb_build_object(
    'unit', pg_catalog.to_jsonb(v_unit), 'orderItem', pg_catalog.to_jsonb(v_item),
    'orderNumber', v_order.order_number,
    'units', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(po)), '[]'::jsonb)
      from public.production_orders po where po.organization_id = p_org_id
        and po.order_item_id = v_item.id and (v_item.quantity = 1 or po.id = p_unit_id)),
    'steps', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)), '[]'::jsonb)
      from public.production_order_steps s join public.production_orders po
        on po.id = s.production_order_id and po.organization_id = s.organization_id
      where po.organization_id = p_org_id and po.order_item_id = v_item.id
        and (v_item.quantity = 1 or po.id = p_unit_id)),
    'allocations', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a)), '[]'::jsonb)
      from public.allocations a join public.production_orders po
        on po.id = a.production_order_id and po.organization_id = a.organization_id
      where po.organization_id = p_org_id and po.order_item_id = v_item.id
        and (v_item.quantity = 1 or po.id = p_unit_id)),
    'schedules', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ps)), '[]'::jsonb)
      from public.production_schedules ps where ps.organization_id = p_org_id
        and ps.order_item_id = v_item.id),
    'projectSections', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(psi)), '[]'::jsonb)
      from public.project_section_items psi where psi.organization_id = p_org_id
        and psi.order_item_id = v_item.id),
    'resourceAllocations', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ra)), '[]'::jsonb)
      from public.resource_allocations ra where ra.organization_id = p_org_id
        and ra.order_item_id = v_item.id),
    'engineeringProject', (select pg_catalog.to_jsonb(ep) from public.engineering_projects ep
      where ep.organization_id = p_org_id and ep.order_id = v_order.id),
    'projectSectionsMetadata', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ps)), '[]'::jsonb)
      from public.project_sections ps join public.engineering_projects ep
        on ep.id = ps.project_id and ep.organization_id = ps.organization_id
      where ep.organization_id = p_org_id and ep.order_id = v_order.id)
  ) into v_snapshot;

  -- Um evento independente mantém o estado físico da forma após a cascata.
  insert into public.withdrawn_unit_form_events (
    source_allocation_id, organization_id, source_unit_id, mold_position_id,
    mold_catalog_codes, occupied_until_at
  )
  select a.id, a.organization_id, po.id, a.mold_position_id,
    a.mold_catalog_codes, coalesce(a.occupied_until_at, a.scheduled_date::timestamptz)
  from public.allocations a join public.production_orders po
    on po.id = a.production_order_id and po.organization_id = a.organization_id
  where po.organization_id = p_org_id and po.order_item_id = v_item.id
    and (v_item.quantity = 1 or po.id = p_unit_id)
    and a.status <> 'cancelled' and pg_catalog.cardinality(a.mold_catalog_codes) > 0
    and (a.status = 'done' or exists (select 1 from public.production_order_steps s
      where s.organization_id = p_org_id and s.production_order_id = po.id
        and s.step_kind in ('preparacao', 'concretagem') and s.status = 'done'))
  on conflict (source_allocation_id) do nothing;

  if v_item.quantity > 1 then
    if v_section_item.id is not null then
      if v_section_item.quantity > 1 then
        update public.project_section_items set quantity = quantity - 1
        where organization_id = p_org_id and id = v_section_item.id;
      else
        delete from public.project_section_items
        where organization_id = p_org_id and id = v_section_item.id;
        delete from public.project_sections ps
        where ps.organization_id = p_org_id and ps.id = v_section_item.section_id
          and not exists (select 1 from public.project_section_items psi
            where psi.organization_id = p_org_id and psi.section_id = ps.id);
      end if;
    end if;
    select * into v_schedule from public.production_schedules ps
    where ps.organization_id = p_org_id and ps.order_item_id = v_item.id
      and ps.work_date = v_unit.planned_cast_date for update;
    if found then
      if v_schedule.planned_quantity > 1 then
        update public.production_schedules ps set
          planned_quantity = ps.planned_quantity - 1,
          planned_minutes = greatest(1, ps.planned_minutes
            - pg_catalog.ceil(ps.planned_minutes::numeric / ps.planned_quantity)::integer),
          actual_quantity = greatest(0, ps.actual_quantity - case when v_cast_done then 1 else 0 end)
        where ps.organization_id = p_org_id and ps.id = v_schedule.id;
      else
        delete from public.production_schedules ps
        where ps.organization_id = p_org_id and ps.id = v_schedule.id;
      end if;
    end if;
    update public.production_order_steps s set status = 'cancelled'
      where s.organization_id = p_org_id and s.production_order_id = p_unit_id
        and s.status in ('planned', 'in_progress');
    update public.allocations a set status = 'cancelled',
      released_at = greatest(pg_catalog.now(), coalesce(a.assigned_at, pg_catalog.now()))
      where a.organization_id = p_org_id and a.production_order_id = p_unit_id
        and a.status in ('planned', 'in_progress');
    update public.production_orders po set status = 'cancelled'
      where po.organization_id = p_org_id and po.id = p_unit_id;
    update public.order_items oi set quantity = oi.quantity - 1
      where oi.organization_id = p_org_id and oi.id = v_item.id;
    v_remaining := v_item.quantity - 1;
  else
    -- A última unidade não pode deixar um item com quantidade zero. O estado
    -- completo já está em v_snapshot e a forma montada está no evento acima.
    if not exists (select 1 from public.order_items oi
      where oi.organization_id = p_org_id and oi.order_id = v_order.id and oi.id <> v_item.id) then
      delete from public.engineering_projects ep
      where ep.organization_id = p_org_id and ep.order_id = v_order.id;
    end if;
    delete from public.resource_allocations ra
      where ra.organization_id = p_org_id and ra.order_item_id = v_item.id;
    delete from public.production_orders po
      where po.organization_id = p_org_id and po.order_item_id = v_item.id;
    delete from public.order_items oi
      where oi.organization_id = p_org_id and oi.id = v_item.id;
    delete from public.project_sections ps
      where ps.organization_id = p_org_id
        and ps.project_id in (select ep.id from public.engineering_projects ep
          where ep.organization_id = p_org_id and ep.order_id = v_order.id)
        and not exists (select 1 from public.project_section_items psi
          where psi.organization_id = p_org_id and psi.section_id = ps.id);
    v_item_removed := true;
    v_remaining := 0;
  end if;

  if not exists (select 1 from public.order_items oi
    where oi.organization_id = p_org_id and oi.order_id = v_order.id) then
    update public.orders o set status = 'orcamento', approved_at = null,
      planned_start_date = null, planned_end_date = null, forecast_end_date = null
    where o.organization_id = p_org_id and o.id = v_order.id;
  elsif public.order_all_units_ready(p_org_id, v_order.id) then
    update public.orders o set status = 'concluido'
    where o.organization_id = p_org_id and o.id = v_order.id;
  elsif not public.factory_order_has_started_production(p_org_id, v_order.id)
    and v_order.status = 'em_producao' then
    update public.orders o set status = 'aprovado'
    where o.organization_id = p_org_id and o.id = v_order.id;
  end if;

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, payload)
  values (p_org_id, 'production_orders', p_unit_id, 'withdraw',
    pg_catalog.jsonb_build_object('itemRemoved', v_item_removed,
      'quantityAfter', v_remaining, 'before', v_snapshot));
  return pg_catalog.jsonb_build_object('orderId', v_order.id, 'orderItemId', v_item.id,
    'unitId', p_unit_id, 'itemRemoved', v_item_removed, 'quantityAfter', v_remaining,
    'orderStatus', (select o.status from public.orders o where o.id = v_order.id));
end;
$function$;

create or replace function public.delete_order_with_history(p_org_id uuid, p_order_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_order public.orders;
  v_had_plan boolean := false;
  v_snapshot jsonb;
  v_description text;
begin
  -- Mesma ordem do commit_factory_simulation: advisory primeiro, depois a linha.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0)
  );
  perform 1 from public.factory_plan_revisions r
    where r.organization_id = p_org_id for update;
  if not found then
    raise exception 'Unidade de Planejamento não inicializada.' using errcode = '23503';
  end if;

  select * into v_order from public.orders o
  where o.organization_id = p_org_id and o.id = p_order_id for update;
  if not found then raise exception 'Pedido não encontrado.' using errcode = 'P0002'; end if;

  select exists (select 1 from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = p_order_id)
    or exists (select 1 from public.production_schedules ps
      where ps.organization_id = p_org_id and ps.order_id = p_order_id)
    into v_had_plan;

  select pg_catalog.jsonb_build_object(
    'order', pg_catalog.to_jsonb(v_order),
    'items', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(oi)), '[]'::jsonb)
      from public.order_items oi where oi.organization_id = p_org_id and oi.order_id = p_order_id),
    'productionUnits', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(po)), '[]'::jsonb)
      from public.production_orders po where po.organization_id = p_org_id and po.order_id = p_order_id),
    'productionSteps', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)), '[]'::jsonb)
      from public.production_order_steps s join public.production_orders po
        on po.organization_id = s.organization_id and po.id = s.production_order_id
      where po.organization_id = p_org_id and po.order_id = p_order_id),
    'positionAllocations', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a)), '[]'::jsonb)
      from public.allocations a join public.production_orders po
        on po.organization_id = a.organization_id and po.id = a.production_order_id
      where po.organization_id = p_org_id and po.order_id = p_order_id),
    'productionSchedules', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ps)), '[]'::jsonb)
      from public.production_schedules ps where ps.organization_id = p_org_id and ps.order_id = p_order_id),
    'labels', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(l)), '[]'::jsonb)
      from public.production_labels l where l.organization_id = p_org_id and l.order_id = p_order_id),
    'labelVersions', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v)), '[]'::jsonb)
      from public.production_label_versions v where v.organization_id = p_org_id and v.order_id = p_order_id),
    'labelPrintEvents', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e)), '[]'::jsonb)
      from public.production_label_print_events e join public.production_label_versions v
        on v.organization_id = e.organization_id
        and v.production_order_id = e.production_order_id and v.version_number = e.version_number
      where e.organization_id = p_org_id and v.order_id = p_order_id),
    'resourceAllocations', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ra)), '[]'::jsonb)
      from public.resource_allocations ra join public.order_items oi
        on oi.organization_id = ra.organization_id and oi.id = ra.order_item_id
      where oi.organization_id = p_org_id and oi.order_id = p_order_id),
    'stockReservations', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(sr)), '[]'::jsonb)
      from public.stock_reservations sr join public.order_items oi
        on oi.organization_id = sr.organization_id and oi.id = sr.order_item_id
      where oi.organization_id = p_org_id and oi.order_id = p_order_id),
    'stockMovements', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(sm)), '[]'::jsonb)
      from public.stock_movements sm where sm.organization_id = p_org_id and sm.order_id = p_order_id),
    'delayAdjustments', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(da)), '[]'::jsonb)
      from public.delay_adjustments da where da.organization_id = p_org_id and da.order_id = p_order_id),
    'engineeringProjects', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ep)), '[]'::jsonb)
      from public.engineering_projects ep where ep.organization_id = p_org_id and ep.order_id = p_order_id),
    'projectSections', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ps)), '[]'::jsonb)
      from public.project_sections ps join public.engineering_projects ep
        on ep.organization_id = ps.organization_id and ep.id = ps.project_id
      where ep.organization_id = p_org_id and ep.order_id = p_order_id),
    'projectSectionItems', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(psi)), '[]'::jsonb)
      from public.project_section_items psi join public.project_sections ps
        on ps.organization_id = psi.organization_id and ps.id = psi.section_id
      join public.engineering_projects ep
        on ep.organization_id = ps.organization_id and ep.id = ps.project_id
      where ep.organization_id = p_org_id and ep.order_id = p_order_id)
  ) into v_snapshot;

  insert into public.withdrawn_unit_form_events (
    source_allocation_id, organization_id, source_unit_id, mold_position_id,
    mold_catalog_codes, occupied_until_at
  )
  select a.id, a.organization_id, po.id, a.mold_position_id,
    a.mold_catalog_codes, coalesce(a.occupied_until_at, a.scheduled_date::timestamptz)
  from public.allocations a join public.production_orders po
    on po.organization_id = a.organization_id and po.id = a.production_order_id
  where po.organization_id = p_org_id and po.order_id = p_order_id
    and a.status <> 'cancelled' and pg_catalog.cardinality(a.mold_catalog_codes) > 0
    and (a.status = 'done' or exists (select 1 from public.production_order_steps s
      where s.organization_id = p_org_id and s.production_order_id = po.id
        and s.step_kind in ('preparacao', 'concretagem') and s.status = 'done'))
  on conflict (source_allocation_id) do nothing;

  delete from public.resource_allocations ra using public.order_items oi
    where ra.organization_id = p_org_id and oi.organization_id = p_org_id
      and ra.order_item_id = oi.id and oi.order_id = p_order_id;
  delete from public.production_labels l
    where l.organization_id = p_org_id and l.order_id = p_order_id;
  delete from public.production_orders po
    where po.organization_id = p_org_id and po.order_id = p_order_id;

  v_description := coalesce(nullif(v_order.order_number, ''), p_order_id::text);
  delete from public.orders where organization_id = p_org_id and id = p_order_id;

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, payload)
    values (p_org_id, 'orders', p_order_id, 'delete',
      pg_catalog.jsonb_build_object('description', v_description,
        'hadPlan', v_had_plan, 'history', v_snapshot));
  return pg_catalog.jsonb_build_object('kind', 'order', 'id', p_order_id,
    'hadPlan', v_had_plan, 'historyArchived', true);
end;
$function$;

commit;

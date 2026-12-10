begin;
-- Planejamento por peças e capacidade. Preserva cadastros e histórico físico.
alter table public.production_orders add column preparation_group_key text;

-- Só novos pedidos recebem números aleatórios. O histórico não é renumerado.
create or replace function public.generate_order_number(p_org_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare bytes bytea; number_value numeric; code text; attempt integer; i integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prelux-order-number:' || p_org_id::text,0));
  for attempt in 1..100 loop
    bytes := extensions.gen_random_bytes(6); number_value := 0;
    for i in 0..5 loop number_value := number_value * 256 + pg_catalog.get_byte(bytes,i); end loop;
    code := (1000000000 + mod(number_value,9000000000))::bigint::text;
    if not exists(select 1 from public.orders o where o.organization_id=p_org_id and o.order_number=code) then return code; end if;
  end loop;
  raise exception 'Não foi possível gerar um número de pedido único; tente novamente.';
end; $$;
revoke all on function public.generate_order_number(uuid) from public,anon,authenticated;
grant execute on function public.generate_order_number(uuid) to service_role;
create or replace function public.keep_order_number_generated()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' then
    if new.order_number is null or new.order_number !~ '^[0-9]{10}$' then
      new.order_number := public.generate_order_number(new.organization_id);
    end if;
  elsif new.order_number is distinct from old.order_number then new.order_number:=old.order_number;
  end if;
  return new;
end; $$;
revoke all on function public.keep_order_number_generated() from public,anon,authenticated;
create unique index orders_org_numeric_number_uidx on public.orders(organization_id,order_number)
where order_number ~ '^[0-9]{10}$';

CREATE OR REPLACE FUNCTION public.commit_order_plan(p_org_id uuid, p_order_id uuid, p_plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  unit_row jsonb;
  step_row jsonb;
  item_id uuid;
  v_piece_type_id uuid;
  position_id uuid;
  production_order_id uuid;
  unit_sequence integer;
  step_sequence smallint;
  schedule_count integer := 0;
  allocation_count integer := 0;
  planned_end date;
  planned_start date;
  forecast_end date;
  adjustment_days integer;
begin
  if p_plan is null or jsonb_typeof(p_plan->'units') is distinct from 'array' then
    raise exception 'Plano inválido: units precisa ser uma lista';
  end if;
  if not exists (select 1 from public.orders where id = p_order_id and organization_id = p_org_id and is_active = true) then
    raise exception 'Pedido não encontrado';
  end if;
  if public.factory_order_has_started_production(p_org_id, p_order_id) then
    raise exception 'Pedido com produção iniciada não pode ser replanejado.';
  end if;
  if exists (
    select 1 from public.production_schedules
    where organization_id = p_org_id and order_id = p_order_id and status in ('in_progress', 'done')
  ) or exists (
    select 1 from public.production_orders
    where organization_id = p_org_id and order_id = p_order_id and status in ('in_progress', 'done', 'scrapped')
  ) or exists (
    select 1 from public.allocations a
    join public.production_orders po on po.id = a.production_order_id
    where po.organization_id = p_org_id and po.order_id = p_order_id and a.status in ('in_progress', 'done')
  ) then
    raise exception 'Pedido com produção iniciada ou concluída não pode ser replanejado.';
  end if;

  delete from public.allocations a using public.production_orders po
  where a.production_order_id = po.id and po.organization_id = p_org_id and po.order_id = p_order_id and a.status = 'planned';
  delete from public.production_orders
  where organization_id = p_org_id and order_id = p_order_id and status = 'planned';
  delete from public.production_schedules
  where organization_id = p_org_id and order_id = p_order_id and status = 'planned';

  for unit_row in select value from jsonb_array_elements(p_plan->'units') loop
    item_id := nullif(unit_row->>'itemId', '')::uuid;
    v_piece_type_id := nullif(unit_row->>'pieceTypeId', '')::uuid;
    unit_sequence := nullif(unit_row->>'unitSequence', '')::integer;
    if item_id is null or unit_sequence is null or unit_sequence < 1 then
      raise exception 'Unidade programada sem item ou sequência válida.';
    end if;
    if not exists (
      select 1 from public.order_items oi
      where oi.id = item_id and oi.organization_id = p_org_id and oi.order_id = p_order_id and oi.piece_type_id = v_piece_type_id and unit_sequence <= oi.quantity
    ) then raise exception 'Item da programação não pertence ao pedido informado.'; end if;
    if not exists (
      select 1 from public.calendar_days cd
      where cd.organization_id = p_org_id and cd.date = (unit_row->>'castDate')::date and cd.is_working = true
    ) then raise exception 'A concretagem precisa ocorrer em um dia útil do calendário.'; end if;
    insert into public.production_orders (
      organization_id, order_id, order_item_id, unit_sequence, preparation_group_key,
      planned_cast_date, planned_cure_start_date, planned_cure_end_date,
      planned_finish_date, planned_end_date, forecast_end_date,
      curing_days, production_minutes_snapshot, status
    ) values (
      p_org_id, p_order_id, item_id, unit_sequence, unit_row->>'preparationGroupKey',
      (unit_row->>'castDate')::date, (unit_row->>'cureStartDate')::date,
      (unit_row->>'cureEndDate')::date, (unit_row->>'finishDate')::date,
      (unit_row->>'plannedEndDate')::date, (unit_row->>'plannedEndDate')::date,
      (unit_row->>'curingDays')::smallint,
      coalesce((unit_row->>'productionMinutesSnapshot')::integer, 0), 'planned'
    ) returning id into production_order_id;

    if jsonb_typeof(unit_row->'steps') = 'array' then
      for step_row in select value from jsonb_array_elements(unit_row->'steps') loop
        step_sequence := nullif(step_row->>'sequence', '')::smallint;
        insert into public.production_order_steps (
          organization_id, production_order_id, step_kind, sequence, duration_minutes,
          planned_start_at, planned_end_at, status, notes
        ) values (
          p_org_id, production_order_id, step_row->>'stepKind', step_sequence,
          nullif(step_row->>'durationMinutes', '')::integer,
          nullif(step_row->>'plannedStartAt', '')::timestamptz,
          nullif(step_row->>'plannedEndAt', '')::timestamptz,
          coalesce(nullif(step_row->>'status', ''), 'planned'),
          nullif(trim(step_row->>'notes'), '')
        );
      end loop;
    end if;

    allocation_count := allocation_count + 1;
  end loop;

  insert into public.production_schedules (
    organization_id, order_id, order_item_id, piece_type_id,
    work_date, planned_quantity, planned_minutes, status
  )
  select p_org_id, po.order_id, po.order_item_id, oi.piece_type_id,
    po.planned_cast_date, count(*)::integer, sum(po.production_minutes_snapshot)::integer, 'planned'
  from public.production_orders po
  join public.order_items oi on oi.id = po.order_item_id
  where po.organization_id = p_org_id and po.order_id = p_order_id and po.status = 'planned'
  group by po.order_id, po.order_item_id, oi.piece_type_id, po.planned_cast_date;
  get diagnostics schedule_count = row_count;

  planned_start := nullif(p_plan->>'effectiveStartDate', '')::date;
  planned_end := nullif(p_plan->>'plannedEndDate', '')::date;
  select coalesce(sum(impact_days), 0)::integer into adjustment_days
  from public.delay_adjustments where organization_id = p_org_id and order_id = p_order_id;
  forecast_end := case when planned_end is null then null else planned_end + adjustment_days end;
  update public.production_orders
  set forecast_end_date = planned_end_date + adjustment_days
  where organization_id = p_org_id and order_id = p_order_id and status = 'planned';

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (p_org_id, 'planning', p_order_id, 'plan_committed', 'acesso-publico', p_plan);
  return jsonb_build_object(
    'orderId', p_order_id, 'unitCount', allocation_count, 'scheduleCount', schedule_count,
    'plannedStartDate', planned_start, 'plannedEndDate', planned_end, 'forecastEndDate', forecast_end
  );
end;
$function$

;
CREATE OR REPLACE FUNCTION public.add_order_piece_item(p_org_id uuid, p_registration jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order_id uuid := nullif(p_registration->>'orderId', '')::uuid;
  v_item_id uuid := nullif(p_registration->>'itemId', '')::uuid;
  v_piece_id uuid := nullif(p_registration->>'pieceId', '')::uuid;
  v_item jsonb := p_registration->'item';
  v_piece jsonb := p_registration->'piece';
  v_catalogs jsonb := v_piece->'moldCatalogs';
  v_plans jsonb := p_registration->'plans';
  v_calendar_days jsonb := p_registration->'planningCalendarDays';
  v_order_status public.order_status;
  v_order_number text;
  v_client_id uuid;
  v_start_date date;
  v_due_date date;
  v_piece_code text;
  v_piece_name text;
  v_piece_kind text;
  v_piece_observations text;
  v_item_observations text;
  v_quantity integer;
  v_sequence integer;
  v_expected_sequence integer;
  v_x numeric;
  v_y numeric;
  v_z numeric;
  v_volume_cm3 numeric;
  v_volume_m3 numeric;
  v_weight_kg numeric;
  v_casting_minutes integer;
  v_catalog_count integer;
  v_catalog_code text;
  v_day jsonb;
  v_queue_result jsonb := '{}'::jsonb;
  v_target_commit jsonb;
  v_target_planned boolean := false;
  v_position_codes text[] := array[]::text[];
begin
  if p_org_id is null or p_registration is null
    or jsonb_typeof(p_registration) is distinct from 'object' then
    raise exception 'Envie a unidade e os dados do item em formato válido.';
  end if;
  if not exists (select 1 from public.organizations where id = p_org_id) then
    raise exception 'Unidade não encontrada.';
  end if;
  if v_order_id is null or v_item_id is null or v_piece_id is null then
    raise exception 'Pedido, item e peça precisam de identificadores válidos.';
  end if;
  if jsonb_typeof(v_item) is distinct from 'object'
    or jsonb_typeof(v_piece) is distinct from 'object'
    or jsonb_typeof(v_catalogs) is distinct from 'object'
    or jsonb_typeof(v_plans) is distinct from 'array'
    or jsonb_typeof(v_calendar_days) is distinct from 'array' then
    raise exception 'Os dados do item, da peça, das formas e do planejamento são inválidos.';
  end if;
  if jsonb_array_length(v_plans) > 1000 or jsonb_array_length(v_calendar_days) > 5000 then
    raise exception 'O item excede os limites de planejamento.';
  end if;

  -- Serializa itens do mesmo pedido para manter a sequência e as quantidades consistentes.
  perform pg_advisory_xact_lock(hashtext(v_order_id::text)::bigint);
  select o.status, o.order_number, o.client_id, o.start_date, o.requested_due_date
  into v_order_status, v_order_number, v_client_id, v_start_date, v_due_date
  from public.orders o
  where o.organization_id = p_org_id and o.id = v_order_id and o.is_active = true
  for update;
  if not found then raise exception 'Pedido não encontrado ou inativo.'; end if;
  if v_order_status in ('cancelado', 'entregue', 'concluido') then
    raise exception 'Não é possível incluir itens em um pedido encerrado.';
  end if;
  if exists (select 1 from public.engineering_projects ep where ep.organization_id = p_org_id and ep.order_id = v_order_id) then
    raise exception 'Este pedido já avançou para Engenharia; inclua os itens antes de criar o projeto.';
  end if;
  if exists (
    select 1 from public.production_orders po
    where po.organization_id = p_org_id and po.order_id = v_order_id
      and po.status in ('in_progress', 'done', 'scrapped')
  ) or exists (
    select 1 from public.production_schedules ps
    where ps.organization_id = p_org_id and ps.order_id = v_order_id
      and ps.status in ('in_progress', 'done')
  ) then
    raise exception 'Não é possível incluir itens depois do início da produção.';
  end if;

  select coalesce(max(oi.sequence), 0) + 1 into v_expected_sequence
  from public.order_items oi where oi.organization_id = p_org_id and oi.order_id = v_order_id;
  v_sequence := nullif(p_registration->>'sequence', '')::integer;
  if v_sequence is distinct from v_expected_sequence then
    raise exception 'A lista de itens mudou; atualize e tente salvar novamente.';
  end if;
  v_quantity := nullif(v_item->>'quantity', '')::integer;
  if v_quantity is null or v_quantity < 1 then raise exception 'Informe uma quantidade inteira maior que zero.'; end if;

  v_piece_code := upper(nullif(trim(v_piece->>'code'), ''));
  v_piece_name := nullif(trim(v_piece->>'name'), '');
  v_piece_kind := nullif(trim(v_piece->>'pieceKind'), '');
  v_piece_observations := nullif(trim(v_piece->>'observations'), '');
  v_item_observations := nullif(trim(v_item->>'observations'), '');
  v_x := nullif(v_piece->>'dimensionXcm', '')::numeric;
  v_y := nullif(v_piece->>'dimensionYcm', '')::numeric;
  v_z := nullif(v_piece->>'dimensionZcm', '')::numeric;
  if v_piece_code is null or length(v_piece_code) > 60 or v_piece_name is null or length(v_piece_name) > 180 then
    raise exception 'Informe código e nome válidos para a peça.';
  end if;
  if v_piece_kind is null or v_piece_kind not in ('braco', 'pilar', 'viga', 'placa') then raise exception 'Tipo de peça inválido.'; end if;
  if v_x is null or v_y is null or v_z is null or least(v_x, v_y, v_z) <= 0
    or greatest(v_x, v_y, v_z) > 1000000 then
    raise exception 'Informe X, Y e Z positivos em centímetros.';
  end if;
  if exists (select 1 from public.piece_types pt where pt.organization_id = p_org_id and upper(pt.code) = v_piece_code) then
    raise exception 'Já existe uma peça com esse código nesta unidade.';
  end if;

  -- O banco recalcula os indicadores; não confia nos números enviados pela tela.
  v_volume_cm3 := v_x * v_y * v_z;
  v_volume_m3 := v_volume_cm3 / 1000000;
  v_weight_kg := v_volume_cm3 * 2.5 / 1000;

  -- A carga de concretagem alimenta a capacidade do dia. O tempo total da
  -- peça vem das etapas concretagem, cura e acabamento; a preparação da forma
  -- só antecede a concretagem quando a montagem ainda não está pronta.
  select cc.numeric_value::integer into v_casting_minutes
  from public.calculation_constants cc
  where cc.organization_id = p_org_id
    and cc.constant_key = 'casting_duration_minutes'
    and cc.unit = 'min'
    and cc.numeric_value > 0
    and cc.numeric_value = trunc(cc.numeric_value)
    and cc.numeric_value <= 2147483647;
  if v_casting_minutes is null then
    raise exception 'Configure a duração positiva da concretagem em minutos para esta unidade.';
  end if;

  insert into public.piece_types (
    id, organization_id, code, name, piece_kind,
    dimension_x_cm, dimension_y_cm, dimension_z_cm, dimensions,
    volume_cm3, volume_m3, weight_kg, production_minutes_per_unit,
    observations, custom_fields
  ) values (
    v_piece_id, p_org_id, v_piece_code, v_piece_name, v_piece_kind,
    v_x, v_y, v_z, format('%s x %s x %s cm', v_x, v_y, v_z),
    v_volume_cm3, v_volume_m3, v_weight_kg, v_casting_minutes,
    v_piece_observations, '{}'::jsonb
  );

insert into public.order_items (
    id, organization_id, order_id, piece_type_id, quantity,
    production_minutes_snapshot, sequence, observations
  ) values (
    v_item_id, p_org_id, v_order_id, v_piece_id, v_quantity,
    v_casting_minutes, v_sequence, v_item_observations
  );

  for v_day in select value from jsonb_array_elements(v_calendar_days)
  loop
    insert into public.calendar_days (
      organization_id, date, is_working, capacity_minutes, source, exception_id, note, generated_at
    ) values (
      p_org_id, (v_day->>'date')::date, (v_day->>'is_working')::boolean,
      (v_day->>'capacity_minutes')::integer, coalesce(nullif(v_day->>'source', ''), 'regra'),
      nullif(v_day->>'exception_id', '')::uuid, nullif(trim(v_day->>'note'), ''), now()
    ) on conflict (organization_id, date) do update set
      is_working = excluded.is_working,
      capacity_minutes = excluded.capacity_minutes,
      source = excluded.source,
      exception_id = excluded.exception_id,
      note = excluded.note,
      generated_at = excluded.generated_at;
  end loop;

  if jsonb_array_length(v_plans) > 0 and v_order_status <> 'orcamento' then
    v_queue_result := public.commit_planning_queue(p_org_id, v_plans);
    select exists (
      select 1 from jsonb_array_elements(v_plans) plan(value)
      where plan.value->>'orderId' = v_order_id::text
    ) into v_target_planned;
    select result.value into v_target_commit
    from jsonb_array_elements(coalesce(v_queue_result->'orders', '[]'::jsonb)) result(value)
    where result.value->>'orderId' = v_order_id::text;
  end if;

  if v_order_status = 'orcamento' then
    -- O orçamento pode ser simulado, mas não conserva posição reservada.
    perform public.commit_order_plan(p_org_id, v_order_id, jsonb_build_object('units', '[]'::jsonb));
    update public.orders
    set planned_start_date = null, planned_end_date = null, forecast_end_date = null
    where organization_id = p_org_id and id = v_order_id;
  end if;

  select coalesce(array_agg(distinct mp.code order by mp.code), array[]::text[])
  into v_position_codes
  from public.production_orders po
  join public.allocations a on a.organization_id = po.organization_id and a.production_order_id = po.id
  join public.mold_positions mp on mp.organization_id = a.organization_id and mp.id = a.mold_position_id
  where po.organization_id = p_org_id and po.order_id = v_order_id;

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (
    p_org_id, 'order_items', v_item_id, 'order_item_received', 'acesso-publico',
    jsonb_build_object('orderId', v_order_id, 'orderNumber', v_order_number,
      'pieceId', v_piece_id, 'sequence', v_sequence, 'positionCodes', to_jsonb(v_position_codes))
  );

  return jsonb_build_object(
    'orderId', v_order_id, 'orderNumber', v_order_number,
    'itemId', v_item_id, 'pieceId', v_piece_id, 'sequence', v_sequence,
    'positionCodes', to_jsonb(v_position_codes),
    'planning', jsonb_build_object(
      'committed', v_target_planned,
      'simulatedOnly', v_order_status = 'orcamento',
      'waitingForPosition', case when v_order_status = 'orcamento' then false else not v_target_planned end,
      'plannedUnitCount', coalesce(nullif(v_target_commit->>'unitCount', '')::integer, 0)
    )
  );
end;
$function$

;
CREATE OR REPLACE FUNCTION public.save_piece_type(p_org_id uuid, p_record jsonb, p_mold_catalogs jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid := nullif(p_record->>'id', '')::uuid;
  v_code text := upper(nullif(trim(p_record->>'code'), ''));
  v_name text := nullif(trim(p_record->>'name'), '');
  v_kind text := nullif(trim(p_record->>'pieceKind'), '');
  v_x numeric := nullif(p_record->>'dimensionXcm', '')::numeric;
  v_y numeric := nullif(p_record->>'dimensionYcm', '')::numeric;
  v_z numeric := nullif(p_record->>'dimensionZcm', '')::numeric;
  v_arm text := nullif(trim(p_mold_catalogs->>'braco'), '');
  v_bed text := nullif(trim(p_mold_catalogs->>'leito'), '');
  v_side text := nullif(trim(p_mold_catalogs->>'lateral'), '');
  v_row public.piece_types;
begin
  if v_code is null or v_name is null then raise exception 'Informe código e nome da peça.'; end if;
  if v_kind is null or v_kind not in ('braco','pilar','viga') then raise exception 'Selecione Braço, Pilar ou Viga.'; end if;
  if v_x is null or v_y is null or v_z is null or v_x <= 0 or v_y <= 0 or v_z <= 0 then
    raise exception 'Informe dimensões X, Y e Z maiores que zero, em centímetros.';
  end if;
  if coalesce(nullif(p_record->>'productionMinutesPerUnit', '')::integer, 0) <= 0 then
    raise exception 'O tempo de produção registrado precisa ser maior que zero.';
  end if;

  if v_id is not null then
    update public.piece_types set
      code = v_code, name = v_name, piece_kind = v_kind,
      dimension_x_cm = v_x, dimension_y_cm = v_y, dimension_z_cm = v_z,
      dimensions = format('%s × %s × %s cm', v_x, v_y, v_z),
      volume_cm3 = v_x * v_y * v_z,
      volume_m3 = (v_x * v_y * v_z) / 1000000,
      weight_kg = (v_x * v_y * v_z * 2.5) / 1000,
      production_minutes_per_unit = (p_record->>'productionMinutesPerUnit')::integer,
      observations = nullif(trim(p_record->>'observations'), '')
    where id = v_id and organization_id = p_org_id
    returning * into v_row;
    if not found then raise exception 'Tipo de peça não encontrado.'; end if;
  else
    insert into public.piece_types (
      organization_id, code, name, piece_kind, dimension_x_cm, dimension_y_cm, dimension_z_cm,
      dimensions, volume_cm3, weight_kg, volume_m3, production_minutes_per_unit, observations
    ) values (
      p_org_id, v_code, v_name, v_kind, v_x, v_y, v_z,
      format('%s × %s × %s cm', v_x, v_y, v_z), v_x * v_y * v_z,
      (v_x * v_y * v_z * 2.5) / 1000, (v_x * v_y * v_z) / 1000000,
      (p_record->>'productionMinutesPerUnit')::integer,
      nullif(trim(p_record->>'observations'), '')
    ) returning * into v_row;
    v_id := v_row.id;
  end if;

  return to_jsonb(v_row);
end;
$function$

;
CREATE OR REPLACE FUNCTION public.save_channel_piece(p_org_id uuid, p_record jsonb, p_order_id uuid DEFAULT NULL::uuid, p_quantity integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare metrics jsonb; g jsonb; density numeric; minutes integer; piece public.piece_types; piece_id uuid:=nullif(p_record->>'id','')::uuid;
  code text; name text; base numeric; height numeric; mold_code text; item_id uuid; seq integer; order_status text;
begin
  select e.concrete_density_kg_m3 into density from public.engineering_parameter_versions e where e.organization_id=p_org_id order by e.version_number desc limit 1;
  if density is null then raise exception 'Configure a densidade do concreto na Engenharia.'; end if;
  select c.numeric_value::integer into minutes from public.calculation_constants c where c.organization_id=p_org_id and c.constant_key='casting_duration_minutes' and c.unit='min' and c.numeric_value>0 and c.numeric_value=trunc(c.numeric_value);
  if minutes is null then raise exception 'Configure a concretagem em minutos.'; end if;
  metrics:=public.calculate_channel_metrics(p_record->'channelGeometry',density); g:=metrics->'geometry';
  if p_order_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_order_id::text)::bigint);
    select o.status::text into order_status from public.orders o where o.id=p_order_id and o.organization_id=p_org_id and o.is_active for update;
    if not found or order_status in ('cancelado','concluido','entregue') or p_quantity is null or p_quantity<1 then raise exception 'Pedido ou quantidade inválidos.'; end if;
    if piece_id is not null then raise exception 'Inclusão no pedido precisa criar uma nova peça.'; end if;
    if exists(select 1 from public.engineering_projects e where e.organization_id=p_org_id and e.order_id=p_order_id)
      or exists(select 1 from public.production_orders po where po.organization_id=p_org_id and po.order_id=p_order_id and po.status<>'planned') then raise exception 'O pedido já avançou para Engenharia ou produção.'; end if;
  end if;
  base:=coalesce((g->>'outerTopWidthCm')::numeric,(g->>'outerRadiusCm')::numeric*2);
  height:=coalesce((g->>'outerHeightCm')::numeric,(g->>'outerRadiusCm')::numeric);
  name:='Calha '||replace(g->>'profile','_',' ')||' '||base||'×'||height;
  if piece_id is not null then
    select * into piece from public.piece_types where id=piece_id and organization_id=p_org_id and piece_kind='calha' for update;
    if not found then raise exception 'Calha não encontrada.'; end if;
    if exists(select 1 from public.order_items oi where oi.organization_id=p_org_id and oi.piece_type_id=piece_id) then raise exception 'Calha vinculada a pedido mantém suas medidas; cadastre outra peça.'; end if;
    update public.piece_types set name=name,dimension_x_cm=base,dimension_y_cm=(g->>'lengthCm')::numeric,dimension_z_cm=height,
      dimensions=base||' × '||(g->>'lengthCm')||' × '||height||' cm',volume_cm3=(metrics->>'volumeCm3')::numeric,volume_m3=(metrics->>'volumeM3')::numeric,
      weight_kg=(metrics->>'weightKg')::numeric,custom_fields=jsonb_build_object('channelGeometry',g),observations=nullif(p_record->>'observations','') where id=piece_id and organization_id=p_org_id returning * into piece;

  else
    code:=public.next_registration_code('piece');
    insert into public.piece_types(organization_id,code,name,piece_kind,dimension_x_cm,dimension_y_cm,dimension_z_cm,dimensions,volume_cm3,volume_m3,weight_kg,production_minutes_per_unit,custom_fields,observations)
      values(p_org_id,code,name,'calha',base,(g->>'lengthCm')::numeric,height,base||' × '||(g->>'lengthCm')||' × '||height||' cm',
        (metrics->>'volumeCm3')::numeric,(metrics->>'volumeM3')::numeric,(metrics->>'weightKg')::numeric,minutes,jsonb_build_object('channelGeometry',g),nullif(p_record->>'observations','')) returning * into piece;
    piece_id:=piece.id;
  end if;

  if p_order_id is not null then
    select coalesce(max(oi.sequence),0)+1 into seq from public.order_items oi where oi.organization_id=p_org_id and oi.order_id=p_order_id;
    insert into public.order_items(organization_id,order_id,piece_type_id,quantity,production_minutes_snapshot,sequence,observations)
      values(p_org_id,p_order_id,piece_id,p_quantity,minutes,seq,nullif(p_record->>'itemObservations','')) returning id into item_id;
  end if;
  insert into public.audit_logs(organization_id,entity_name,entity_id,action,actor_label,payload)
    values(p_org_id,'piece_types',piece_id,'channel_saved','acesso-publico',jsonb_build_object('geometry',g,'metrics',metrics,'orderId',p_order_id));
  return jsonb_build_object('pieceType',to_jsonb(piece),'pieceName',piece.name,'pieceCode',piece.code,'itemId',item_id,'waitingForMold',false);
end; $function$

;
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
begin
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

  select e.preparation_workdays into v_preparation_days
  from public.production_orders po join public.orders o on o.id=po.order_id and o.organization_id=po.organization_id
  left join public.engineering_parameter_versions e on e.id=o.engineering_parameter_version_id and e.organization_id=o.organization_id
  where po.id=new.production_order_id and po.organization_id=new.organization_id;
  if v_preparation_days is null then
    select e.preparation_workdays into v_preparation_days from public.engineering_parameter_versions e
    where e.organization_id=new.organization_id order by e.version_number desc limit 1;
  end if;
  v_preparation_days := coalesce(v_preparation_days,5);
  if new.step_kind = 'preparacao' and new.status <> 'cancelled' then
    if new.duration_minutes is not null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A preparaÃ§Ã£o precisa de horÃ¡rios exatos e nÃ£o recebe duraÃ§Ã£o em minutos.';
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
      raise exception 'A preparaÃ§Ã£o precisa cobrir os cinco dias Ãºteis imediatamente anteriores Ã  concretagem.';
    end if;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_prep_first
      and cd.is_working and cd.capacity_minutes > 0;
    if (new.planned_start_at at time zone v_timezone)::time <> v_shift_start
      or new.planned_start_at <> timezone(v_timezone, v_prep_first + v_shift_start) then
      raise exception 'A preparaÃ§Ã£o deve comeÃ§ar no inÃ­cio do turno do primeiro dia Ãºtil.';
    end if;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_prep_last
      and cd.is_working and cd.capacity_minutes > 0;
    if new.planned_end_at <> timezone(v_timezone, v_prep_last + v_shift_start)
      + make_interval(mins => v_capacity) then
      raise exception 'A preparaÃ§Ã£o deve terminar no fim do turno do quinto dia Ãºtil.';
    end if;
  end if;

  if new.step_kind = 'concretagem' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A concretagem precisa de duraÃ§Ã£o e horÃ¡rios planejados exatos.';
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
        raise exception 'A concretagem deve usar os minutos do tipo de peÃ§a dentro da capacidade do turno.';
      end if;
    end if;
  end if;

  if new.step_kind = 'cura' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A cura precisa de duraÃ§Ã£o e horÃ¡rios planejados exatos.';
    end if;
    v_daily_step := new.duration_minutes = v_curing_days * 1440;
    if not v_daily_step then
      select (cc.numeric_value * 60)::integer into v_legacy_duration
      from public.calculation_constants cc
      where cc.organization_id = new.organization_id
        and cc.constant_key = 'curing_duration_hours' and cc.unit = 'h';
      if v_legacy_duration is null or new.duration_minutes <> v_legacy_duration then
        raise exception 'A cura deve respeitar os dias corridos do tipo de peÃ§a ou a duraÃ§Ã£o histÃ³rica.';
      end if;
    else
      select cast_step.planned_end_at into v_cast_end
      from public.production_order_steps cast_step
      where cast_step.organization_id = new.organization_id
        and cast_step.production_order_id = new.production_order_id
        and cast_step.step_kind = 'concretagem';
      if v_cast_end is null or new.planned_start_at <> v_cast_end then
        raise exception 'A cura deve comeÃ§ar assim que a concretagem terminar.';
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
      raise exception 'O acabamento precisa ocupar um turno Ãºtil do calendÃ¡rio.';
    end if;
  end if;

  if new.duration_minutes is not null and new.planned_start_at is not null and new.planned_end_at is not null
    and extract(epoch from (new.planned_end_at - new.planned_start_at)) / 60 <> new.duration_minutes then
    raise exception 'Os horÃ¡rios planejados precisam corresponder Ã  duraÃ§Ã£o informada em minutos.';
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
    raise exception 'As etapas planejadas da mesma peÃ§a nÃ£o podem se sobrepor.';
  end if;
  return new;
end;
$function$

;

-- Guarda carga concretada mesmo após retirada/cascata de uma unidade sem posição.
create table public.production_capacity_events (
  source_unit_id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  scheduled_date date not null,
  production_minutes_snapshot integer check(production_minutes_snapshot > 0),
  created_at timestamptz not null default now()
);
create index production_capacity_events_org_date_idx on public.production_capacity_events(organization_id,scheduled_date);
alter table public.production_capacity_events enable row level security;
revoke all on public.production_capacity_events from anon,authenticated;
grant all on public.production_capacity_events to service_role;
create or replace function public.preserve_completed_capacity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.planned_cast_date is not null and (old.status in ('done','pronta') or exists (
    select 1 from public.production_order_steps s where s.production_order_id=old.id
      and s.organization_id=old.organization_id and s.step_kind='concretagem' and s.status='done')) then
    insert into public.production_capacity_events(source_unit_id,organization_id,scheduled_date,production_minutes_snapshot)
    values(old.id,old.organization_id,old.planned_cast_date,nullif(old.production_minutes_snapshot,0))
    on conflict(source_unit_id) do nothing;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $$;
revoke all on function public.preserve_completed_capacity() from public,anon,authenticated;
create trigger preserve_completed_capacity before delete or update of status on public.production_orders
for each row execute function public.preserve_completed_capacity();
create trigger trg_touch_factory_plan_revision after insert or update or delete on public.production_capacity_events
for each row execute function public.touch_factory_plan_revision();


create or replace function public.consumed_production_minutes(p_org_id uuid,p_date date,p_capacity integer)
returns bigint language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(coalesce(events.production_minutes_snapshot,p_capacity)),0)::bigint
  from (
    select e.source_unit_id,e.production_minutes_snapshot from public.production_capacity_events e
    where e.organization_id=p_org_id and e.scheduled_date=p_date
    union all
    select e.source_unit_id,e.production_minutes_snapshot from public.withdrawn_unit_form_events e
    where e.organization_id=p_org_id and e.scheduled_date=p_date and e.casting_completed
      and not exists(select 1 from public.production_capacity_events c where c.source_unit_id=e.source_unit_id)
  ) events
  where not exists(select 1 from public.production_orders po where po.id=events.source_unit_id
    and po.organization_id=p_org_id and po.status in ('planned','in_progress','done','pronta','scrapped'));
$$;
revoke all on function public.consumed_production_minutes(uuid,date,integer) from public,anon,authenticated;
grant execute on function public.consumed_production_minutes(uuid,date,integer) to service_role;

CREATE OR REPLACE FUNCTION public.validate_production_schedule_capacity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_capacity integer;
  v_is_working boolean;
  v_other_minutes bigint;
begin
  if new.status::text not in ('planned', 'in_progress', 'done') then
    return new;
  end if;
  if new.planned_minutes < 1 then
    raise exception 'A carga de concretagem programada precisa ser maior que zero.' using errcode = '23514';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'prelux-production-capacity:' || new.organization_id::text || ':' || new.work_date::text, 0
  ));
  select cd.capacity_minutes, cd.is_working
  into v_capacity, v_is_working
  from public.calendar_days cd
  where cd.organization_id = new.organization_id and cd.date = new.work_date;
  if v_capacity is null or not v_is_working or v_capacity < 1 then
    raise exception 'A programaÃ§Ã£o precisa apontar para um dia Ãºtil com capacidade no calendÃ¡rio.' using errcode = '23514';
  end if;

  select coalesce(sum(ps.planned_minutes), 0)::bigint
  into v_other_minutes
  from public.production_schedules ps
  where ps.organization_id = new.organization_id
    and ps.work_date = new.work_date
    and ps.status::text in ('planned', 'in_progress', 'done')
    and ps.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);

  v_other_minutes := v_other_minutes + public.consumed_production_minutes(new.organization_id,new.work_date,v_capacity);
  if v_other_minutes + new.planned_minutes > v_capacity then
    raise exception 'A concretagem excede a capacidade diÃ¡ria: % minutos planejados para % minutos disponÃ­veis.',
      v_other_minutes + new.planned_minutes, v_capacity using errcode = '23514';
  end if;
  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION public.validate_calendar_day_production_capacity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_scheduled_minutes bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'prelux-production-capacity:' || new.organization_id::text || ':' || new.date::text, 0
  ));

  select coalesce(sum(ps.planned_minutes), 0)::bigint
  into v_scheduled_minutes
  from public.production_schedules ps
  where ps.organization_id = new.organization_id
    and ps.work_date = new.date
    and ps.status::text in ('planned', 'in_progress', 'done');

  v_scheduled_minutes := v_scheduled_minutes + public.consumed_production_minutes(new.organization_id,new.date,new.capacity_minutes);
  if v_scheduled_minutes > 0 and (
    not new.is_working or new.capacity_minutes < v_scheduled_minutes
  ) then
    raise exception 'O calendÃ¡rio nÃ£o pode reduzir a capacidade abaixo dos % minutos jÃ¡ programados para %.',
      v_scheduled_minutes, new.date using errcode = '23514';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.complete_production_step(p_org_id uuid, p_step_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_step public.production_order_steps;
  v_unit public.production_orders;
  v_order public.orders;
  v_now timestamptz := pg_catalog.now();
begin
  select s.* into v_step from public.production_order_steps s
  where s.organization_id = p_org_id and s.id = p_step_id for update;
  if not found then raise exception 'Etapa de produção não encontrada.' using errcode = '23503'; end if;
  select po.* into v_unit from public.production_orders po
  where po.organization_id = p_org_id and po.id = v_step.production_order_id for update;
  select o.* into v_order from public.orders o
  where o.organization_id = p_org_id and o.id = v_unit.order_id for update;
  if v_order.status in ('orcamento', 'cancelado', 'entregue', 'concluido')
    or v_unit.status in ('cancelled', 'scrapped') or v_step.status = 'cancelled' then
    raise exception 'Esta produção não aceita conclusão de etapa.' using errcode = '23514';
  end if;
  if v_step.step_kind='concretagem' and v_unit.preparation_group_key is not null and exists (
    select 1 from public.production_orders po join public.production_order_steps s
      on s.production_order_id=po.id and s.organization_id=po.organization_id
    where po.organization_id=p_org_id and po.order_id=v_unit.order_id
      and po.preparation_group_key=v_unit.preparation_group_key and po.status not in ('cancelled','scrapped')
      and s.step_kind='preparacao' and s.status not in ('done','cancelled')
  ) then raise exception 'Conclua a preparação compartilhada deste tipo e seção antes da concretagem.' using errcode='23514'; end if;
  if v_step.status <> 'done' then
    if exists (select 1 from public.production_order_steps prior
      where prior.organization_id = p_org_id and prior.production_order_id = v_unit.id
        and prior.sequence < v_step.sequence and prior.status <> 'done') then
      raise exception 'Conclua as etapas anteriores antes desta.' using errcode = '23514';
    end if;
    update public.production_order_steps s set status = 'done',
      actual_start_at = coalesce(s.actual_start_at, v_now), actual_end_at = v_now
    where s.organization_id = p_org_id and s.id = p_step_id;
  end if;
  if v_step.step_kind = 'concretagem' then
    update public.allocations a set status = 'done', released_at = coalesce(a.released_at, v_now)
    where a.organization_id = p_org_id and a.production_order_id = v_unit.id
      and a.status in ('planned', 'in_progress');
  end if;
  if not exists (select 1 from public.production_order_steps s
    where s.organization_id = p_org_id and s.production_order_id = v_unit.id and s.status <> 'done')
    and exists (select 1 from public.production_order_steps s
      where s.organization_id = p_org_id and s.production_order_id = v_unit.id and s.step_kind = 'acabamento') then
    update public.production_orders po set status = 'pronta'
    where po.organization_id = p_org_id and po.id = v_unit.id and po.status <> 'pronta';
  elsif v_unit.status = 'planned' then
    update public.production_orders po set status = 'in_progress'
    where po.organization_id = p_org_id and po.id = v_unit.id;
  end if;
  if public.order_all_units_ready(p_org_id, v_unit.order_id) then
    update public.orders o set status = 'concluido'
    where o.organization_id = p_org_id and o.id = v_unit.order_id and o.status <> 'concluido';
  elsif v_order.status in ('aprovado', 'atrasado') then
    update public.orders o set status = 'em_producao'
    where o.organization_id = p_org_id and o.id = v_unit.order_id;
  end if;
  return pg_catalog.jsonb_build_object('orderId', v_unit.order_id, 'productionOrderId', v_unit.id,
    'stepId', p_step_id, 'stepKind', v_step.step_kind,
    'unitStatus', (select po.status from public.production_orders po where po.id = v_unit.id),
    'orderStatus', (select o.status from public.orders o where o.id = v_unit.order_id));
end;
$function$
;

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
$function$

;

revoke all on function public.commit_order_plan(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.add_order_piece_item(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.save_piece_type(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_order_plan(uuid,uuid,jsonb), public.add_order_piece_item(uuid,jsonb), public.save_piece_type(uuid,jsonb,jsonb) to service_role;

commit;

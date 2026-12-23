begin;

-- Regra da forma pronta (23/12/2026).
--
-- Cada item do pedido informa se já existe forma pronta para a peça:
-- - com forma pronta, a preparação dura ready_mold_preparation_workdays
--   (1 dia útil na referência inicial);
-- - sem forma pronta, a forma é preparada em preparation_workdays
--   (5 dias úteis na referência inicial).
-- Os dois valores ficam na versão de Engenharia. Itens do mesmo tipo e seção
-- no pedido compartilham a preparação; se as respostas divergirem, vale o
-- prazo mais longo. Itens e unidades existentes continuam com a preparação
-- completa: mold_ready nasce falso e preparation_workdays nasce vazio.
--
-- Mudança aditiva: colunas novas com padrão e funções redefinidas a partir das
-- versões vigentes (015, 020, 025 e o retrato de produção anterior à 020),
-- acrescentando apenas o campo novo.

alter table public.engineering_parameter_versions
  add column if not exists ready_mold_preparation_workdays smallint not null default 1;
alter table public.engineering_parameter_versions
  drop constraint if exists engineering_parameter_versions_ready_mold_preparation_check;
alter table public.engineering_parameter_versions
  add constraint engineering_parameter_versions_ready_mold_preparation_check
  check (ready_mold_preparation_workdays > 0 and ready_mold_preparation_workdays <= preparation_workdays);
comment on column public.engineering_parameter_versions.ready_mold_preparation_workdays is
  'Dias úteis de preparação quando o item do pedido já tem forma pronta.';

alter table public.order_items
  add column if not exists mold_ready boolean not null default false;
comment on column public.order_items.mold_ready is
  'Há forma pronta para a peça deste item: a preparação usa o prazo curto da Engenharia.';

alter table public.production_orders
  add column if not exists preparation_workdays smallint;
alter table public.production_orders
  drop constraint if exists production_orders_preparation_workdays_check;
alter table public.production_orders
  add constraint production_orders_preparation_workdays_check
  check (preparation_workdays is null or preparation_workdays > 0);
comment on column public.production_orders.preparation_workdays is
  'Dias úteis de preparação usados no plano da unidade; vazio em unidades anteriores à regra da forma pronta.';

CREATE OR REPLACE FUNCTION public.create_engineering_parameter_version(p_organization_id uuid, p_expected_version integer, p_parameters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current_version integer;
  v_new_version public.engineering_parameter_versions%rowtype;
  v_preparation_workdays smallint;
  v_ready_mold_preparation_workdays smallint;
  v_casting_workdays smallint;
  v_curing_calendar_days smallint;
  v_finishing_workdays smallint;
  v_max_castings_per_workday smallint;
  v_maximum_order_calendar_days smallint;
  v_casting_start_time time without time zone;
  v_concrete_density numeric(12,3);
begin
  if p_organization_id is null or p_parameters is null or pg_catalog.jsonb_typeof(p_parameters) <> 'object' then
    raise exception 'Envie a organização e os novos parâmetros de Engenharia.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_organization_id::text),
    pg_catalog.hashtext('engineering_parameter_versions')
  );

  select coalesce(max(epv.version_number), 0)
  into v_current_version
  from public.engineering_parameter_versions epv
  where epv.organization_id = p_organization_id;

  if p_expected_version is distinct from v_current_version then
    raise exception using
      errcode = '40001',
      message = 'Os parâmetros mudaram desde a leitura. Recarregue a versão atual antes de salvar.';
  end if;

  if coalesce(p_parameters->>'preparationWorkdays', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'castingWorkdays', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'curingCalendarDays', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'finishingWorkdays', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'maxCastingsPerWorkday', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'maximumOrderCalendarDays', '') !~ '^[1-9][0-9]*$'
    or coalesce(p_parameters->>'castingStartTime', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(p_parameters->>'concreteDensityKgM3', '') !~ '^[0-9]+([.][0-9]+)?$' then
    raise exception 'Um ou mais parâmetros de Engenharia estão ausentes ou inválidos.';
  end if;

  v_preparation_workdays := (p_parameters->>'preparationWorkdays')::smallint;
  -- Forma pronta (026): chamadores anteriores não enviam o campo; vale 1 dia útil.
  if coalesce(p_parameters->>'readyMoldPreparationWorkdays', '1') !~ '^[1-9][0-9]*$' then
    raise exception 'A preparação com forma pronta precisa ser um número inteiro de dias úteis maior que zero.';
  end if;
  v_ready_mold_preparation_workdays := coalesce(p_parameters->>'readyMoldPreparationWorkdays', '1')::smallint;
  if v_ready_mold_preparation_workdays > v_preparation_workdays then
    raise exception 'A preparação com forma pronta não pode durar mais que a preparação de uma forma nova.';
  end if;
  v_casting_workdays := (p_parameters->>'castingWorkdays')::smallint;
  v_curing_calendar_days := (p_parameters->>'curingCalendarDays')::smallint;
  v_finishing_workdays := (p_parameters->>'finishingWorkdays')::smallint;
  v_max_castings_per_workday := (p_parameters->>'maxCastingsPerWorkday')::smallint;
  v_maximum_order_calendar_days := (p_parameters->>'maximumOrderCalendarDays')::smallint;
  v_casting_start_time := (p_parameters->>'castingStartTime')::time;
  v_concrete_density := (p_parameters->>'concreteDensityKgM3')::numeric(12,3);

  if v_casting_workdays <> 1 or v_finishing_workdays <> 1 then
    raise exception 'A concretagem e o acabamento precisam ocupar um dia útil cada, conforme o processo e as etapas de produção já existentes.';
  end if;

  if v_concrete_density <= 0 then
    raise exception 'A densidade do concreto deve ser maior que zero.';
  end if;

  insert into public.engineering_parameter_versions (
    organization_id,
    version_number,
    preparation_workdays,
    ready_mold_preparation_workdays,
    casting_workdays,
    curing_calendar_days,
    finishing_workdays,
    max_castings_per_workday,
    maximum_order_calendar_days,
    casting_start_time,
    concrete_density_kg_m3
  ) values (
    p_organization_id,
    v_current_version + 1,
    v_preparation_workdays,
    v_ready_mold_preparation_workdays,
    v_casting_workdays,
    v_curing_calendar_days,
    v_finishing_workdays,
    v_max_castings_per_workday,
    v_maximum_order_calendar_days,
    v_casting_start_time,
    v_concrete_density
  ) returning * into v_new_version;

  insert into public.audit_logs (
    organization_id, entity_name, entity_id, action, actor_label, payload
  ) values (
    p_organization_id,
    'engineering_parameter_versions',
    v_new_version.id,
    'create_version',
    'sistema-sem-login',
    pg_catalog.jsonb_build_object(
      'previousVersion', v_current_version,
      'newVersion', pg_catalog.to_jsonb(v_new_version)
    )
  );

  return pg_catalog.to_jsonb(v_new_version);
end;
$function$;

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
    production_minutes_snapshot, sequence, observations, mold_ready
  ) values (
    v_item_id, p_org_id, v_order_id, v_piece_id, v_quantity,
    v_casting_minutes, v_sequence, v_item_observations,
    coalesce(v_item->>'moldReady' = 'true', false)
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
$function$;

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
    insert into public.order_items(organization_id,order_id,piece_type_id,quantity,production_minutes_snapshot,sequence,observations,mold_ready)
      values(p_org_id,p_order_id,piece_id,p_quantity,minutes,seq,nullif(p_record->>'itemObservations',''),
        coalesce(p_record->>'moldReady' = 'true', false)) returning id into item_id;
  end if;
  insert into public.audit_logs(organization_id,entity_name,entity_id,action,actor_label,payload)
    values(p_org_id,'piece_types',piece_id,'channel_saved','acesso-publico',jsonb_build_object('geometry',g,'metrics',metrics,'orderId',p_order_id));
  return jsonb_build_object('pieceType',to_jsonb(piece),'pieceName',piece.name,'pieceCode',piece.code,'itemId',item_id,'waitingForMold',false);
end; $function$;

CREATE OR REPLACE FUNCTION public.save_order_with_items(p_org_id uuid, p_order jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
v_id uuid := nullif(p_order->>'id', '')::uuid;
v_work_id uuid := nullif(p_order->>'workId', '')::uuid;
v_client_id uuid := nullif(p_order->>'clientId', '')::uuid;
v_work_client_id uuid;
v_start_date date := coalesce(nullif(p_order->>'startDate', '')::date, current_date);
v_due_date date := nullif(p_order->>'requestedDueDate', '')::date;
v_status public.order_status := coalesce(nullif(p_order->>'status', ''), 'orcamento')::public.order_status;
v_order public.orders;
v_item jsonb;
v_piece_type_id uuid;
v_quantity integer;
v_minutes integer;
v_sequence integer := 0;
v_count integer := 0;
begin
if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
raise exception 'O pedido precisa ter uma lista de itens.';
end if;
if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
raise exception 'O pedido precisa ter entre 1 e 100 itens.';
end if;
if v_due_date is not null and v_due_date < v_start_date then
raise exception 'O prazo solicitado não pode ser anterior ao início.';
end if;
if v_work_id is not null then
select client_id into v_work_client_id from public.works
where id = v_work_id and organization_id = p_org_id and is_active;
if v_work_client_id is null then raise exception 'Obra não encontrada ou inativa.'; end if;
v_client_id := v_work_client_id;
end if;
if v_client_id is null or not exists (
select 1 from public.clients where id = v_client_id and organization_id = p_org_id and is_active
) then raise exception 'Selecione um cliente ativo.'; end if;
if v_id is not null then
if not exists (select 1 from public.orders where id = v_id and organization_id = p_org_id and is_active) then
raise exception 'Pedido não encontrado.';
end if;
if exists (
select 1 from public.production_schedules
where organization_id = p_org_id and order_id = v_id and status in ('in_progress', 'done')
) then
raise exception 'Pedido com produção iniciada ou concluída não pode ser alterado neste cadastro.';
end if;
if exists (
select 1 from public.resource_allocations a
join public.order_items oi on oi.id = a.order_item_id
where a.organization_id = p_org_id and oi.order_id = v_id
) then
raise exception 'O pedido já tem alocações de recursos registradas; mantenha os itens para preservar o histórico.';
end if;
update public.orders set
order_number = nullif(trim(p_order->>'orderNumber'), ''),
work_id = v_work_id,
client_id = v_client_id,
start_date = v_start_date,
requested_due_date = v_due_date,
planned_end_date = null,
status = v_status,
observations = nullif(trim(p_order->>'observations'), '')
where id = v_id and organization_id = p_org_id
returning * into v_order;
delete from public.production_schedules where organization_id = p_org_id and order_id = v_id and status = 'planned';
update public.stock_reservations set status = 'released', updated_at = now()
where organization_id = p_org_id and order_id = v_id and status = 'reserved';
delete from public.order_items where organization_id = p_org_id and order_id = v_id;
else
insert into public.orders (
organization_id, order_number, work_id, client_id, start_date,
requested_due_date, status, observations
) values (
p_org_id, public.generate_order_number(p_org_id), v_work_id, v_client_id,
v_start_date, v_due_date, v_status, nullif(trim(p_order->>'observations'), '')
) returning * into v_order;
v_id := v_order.id;
end if;
for v_item in select value from jsonb_array_elements(p_items)
loop
v_sequence := v_sequence + 1;
v_piece_type_id := nullif(v_item->>'pieceTypeId', '')::uuid;
v_quantity := nullif(v_item->>'quantity', '')::integer;
if v_piece_type_id is null or v_quantity is null or v_quantity < 1 then
raise exception 'Cada item precisa de um tipo de peça e uma quantidade válida.';
end if;
select production_minutes_per_unit into v_minutes from public.piece_types
where id = v_piece_type_id and organization_id = p_org_id and is_active;
if v_minutes is null then raise exception 'Tipo de peça não encontrado ou inativo.'; end if;
insert into public.order_items (
organization_id, order_id, piece_type_id, quantity, production_minutes_snapshot, sequence, observations, mold_ready
) values (
p_org_id, v_id, v_piece_type_id, v_quantity, v_minutes, v_sequence,
nullif(trim(v_item->>'observations'), ''),
coalesce(v_item->>'moldReady' = 'true', false)
);
v_count := v_count + 1;
end loop;
insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
values (p_org_id, 'orders', v_id, case when v_count > 0 then 'saved_with_items' else 'saved' end, 'acesso-publico', p_order);
return to_jsonb(v_order);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_order_with_project(p_org_id uuid, p_order jsonb, p_items jsonb, p_sections jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id uuid := nullif(p_order->>'id', '')::uuid;
  v_work_id uuid := nullif(p_order->>'workId', '')::uuid;
  v_client_id uuid := nullif(p_order->>'clientId', '')::uuid;
  v_work_client_id uuid;
  v_work_start_date date;
  v_start_date date := coalesce(nullif(p_order->>'startDate', '')::date, current_date);
  v_due_date date := nullif(p_order->>'requestedDueDate', '')::date;
  v_status public.order_status := coalesce(nullif(p_order->>'status', ''), 'orcamento')::public.order_status;
  v_project_id uuid;
  v_order public.orders;
  v_item jsonb;
  v_section jsonb;
  v_section_item jsonb;
  v_item_key text;
  v_section_name text;
  v_item_key_to_id jsonb := '{}'::jsonb;
  v_resolved_sections jsonb := '[]'::jsonb;
  v_resolved_section_items jsonb;
  v_order_item_id uuid;
  v_piece_type_id uuid;
  v_quantity integer;
  v_minutes integer;
  v_sequence integer := 0;
  v_section_sequence integer := 0;
begin
  if v_id is null then
    raise exception 'O salvamento conjunto exige um pedido existente.';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Os itens do pedido precisam ser enviados como uma lista.';
  end if;
  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
    raise exception 'O pedido precisa ter entre um e cem itens.';
  end if;
  if p_sections is null or jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'As seções do projeto precisam ser enviadas como uma lista.';
  end if;
  if jsonb_array_length(p_sections) < 1 or jsonb_array_length(p_sections) > 100 then
    raise exception 'Informe de uma a cem seções para o projeto.';
  end if;
  select ep.id into v_project_id
  from public.engineering_projects ep
  where ep.organization_id = p_org_id and ep.order_id = v_id
  for update;
  if not found then
    raise exception 'O pedido não possui projeto de engenharia para salvar junto.';
  end if;
  select * into v_order
  from public.orders o
  where o.organization_id = p_org_id and o.id = v_id and o.is_active = true
  for update;
  if not found then
    raise exception 'Pedido não encontrado ou inativo.';
  end if;
  if v_due_date is not null and v_due_date < v_start_date then
    raise exception 'O prazo solicitado não pode ser anterior ao início.';
  end if;
  if v_work_id is not null then
    select w.client_id, w.start_date
      into v_work_client_id, v_work_start_date
    from public.works w
    where w.id = v_work_id and w.organization_id = p_org_id and w.is_active = true;
    if not found or v_work_client_id is null then
      raise exception 'Obra não encontrada, inativa ou sem cliente.';
    end if;
    if v_work_start_date is null then
      raise exception 'Cadastre a data de início da obra antes de vincular o pedido.';
    end if;
    v_client_id := v_work_client_id;
    v_start_date := v_work_start_date;
  elsif v_client_id is null or not exists (
    select 1 from public.clients c
    where c.id = v_client_id and c.organization_id = p_org_id and c.is_active = true
  ) then
    raise exception 'Selecione um cliente ativo.';
  end if;
  if v_due_date is not null and v_due_date < v_start_date then
    raise exception 'O prazo solicitado não pode ser anterior ao início.';
  end if;
  if exists (
    select 1 from public.production_schedules ps
    where ps.organization_id = p_org_id and ps.order_id = v_id
      and ps.status in ('in_progress', 'done')
  ) then
    raise exception 'Pedido com produção iniciada ou concluída não pode ser alterado neste cadastro.';
  end if;
  if exists (
    select 1 from public.production_orders po
    where po.organization_id = p_org_id and po.order_id = v_id
      and po.status in ('in_progress', 'done', 'scrapped')
  ) then
    raise exception 'Pedido com unidade de produção iniciada, concluída ou descartada não pode ser alterado neste cadastro.';
  end if;
  if exists (
    select 1 from public.resource_allocations ra
    join public.order_items oi on oi.id = ra.order_item_id and oi.organization_id = ra.organization_id
    where ra.organization_id = p_org_id and oi.order_id = v_id
  ) then
    raise exception 'O pedido já tem alocações de recursos registradas; mantenha os itens para preservar o histórico.';
  end if;

  update public.orders set
    order_number = nullif(trim(p_order->>'orderNumber'), ''),
    work_id = v_work_id,
    client_id = v_client_id,
    start_date = v_start_date,
    requested_due_date = v_due_date,
    planned_end_date = null,
    status = v_status,
    observations = nullif(trim(p_order->>'observations'), '')
  where organization_id = p_org_id and id = v_id
  returning * into v_order;
  if not found then
    raise exception 'Pedido não encontrado.';
  end if;

  delete from public.production_schedules
  where organization_id = p_org_id and order_id = v_id and status = 'planned';
  update public.stock_reservations
  set status = 'released', updated_at = now()
  where organization_id = p_org_id and order_id = v_id and status = 'reserved';
  delete from public.order_items
  where organization_id = p_org_id and order_id = v_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_sequence := v_sequence + 1;
    v_item_key := nullif(trim(v_item->>'itemKey'), '');
    v_piece_type_id := nullif(v_item->>'pieceTypeId', '')::uuid;
    v_quantity := nullif(v_item->>'quantity', '')::integer;
    if v_item_key is null or length(v_item_key) > 80 or (v_item_key_to_id ? v_item_key) then
      raise exception 'Cada item precisa de uma chave temporária única.';
    end if;
    if v_piece_type_id is null or v_quantity is null or v_quantity < 1 then
      raise exception 'Cada item precisa de um tipo de peça e uma quantidade válida.';
    end if;
    select pt.production_minutes_per_unit into v_minutes
    from public.piece_types pt
    where pt.id = v_piece_type_id and pt.organization_id = p_org_id and pt.is_active = true;
    if not found or v_minutes is null then
      raise exception 'Tipo de peça não encontrado ou inativo.';
    end if;
    insert into public.order_items (
      organization_id, order_id, piece_type_id, quantity,
      production_minutes_snapshot, sequence, observations, mold_ready
    ) values (
      p_org_id, v_id, v_piece_type_id, v_quantity, v_minutes, v_sequence,
      nullif(trim(v_item->>'observations'), ''),
      coalesce(v_item->>'moldReady' = 'true', false)
    ) returning id into v_order_item_id;
    v_item_key_to_id := v_item_key_to_id || jsonb_build_object(v_item_key, v_order_item_id::text);
  end loop;

  for v_section in select value from jsonb_array_elements(p_sections) loop
    v_section_sequence := v_section_sequence + 1;
    v_section_name := nullif(trim(v_section->>'sectionName'), '');
    if v_section_name is null or length(v_section_name) > 120 then
      raise exception 'Cada seção precisa de um nome de até 120 caracteres.';
    end if;
    if jsonb_typeof(v_section->'items') is distinct from 'array' then
      raise exception 'Os itens de cada seção precisam ser enviados como uma lista.';
    end if;
    if jsonb_array_length(v_section->'items') < 1 or jsonb_array_length(v_section->'items') > 500 then
      raise exception 'Cada seção precisa de pelo menos um item e pode conter até quinhentos.';
    end if;

    v_resolved_section_items := '[]'::jsonb;
    for v_section_item in select value from jsonb_array_elements(v_section->'items') loop
      v_item_key := nullif(trim(v_section_item->>'itemKey'), '');
      v_order_item_id := nullif(v_item_key_to_id->>v_item_key, '')::uuid;
      v_quantity := nullif(v_section_item->>'quantity', '')::integer;
      if v_order_item_id is null then
        raise exception 'Uma seção referencia um item que não está no pedido editado.';
      end if;
      if v_quantity is null or v_quantity < 1 then
        raise exception 'Cada item da seção precisa ter uma quantidade positiva.';
      end if;
      v_resolved_section_items := v_resolved_section_items || jsonb_build_array(
        jsonb_build_object('orderItemId', v_order_item_id, 'quantity', v_quantity)
      );
    end loop;
    v_resolved_sections := v_resolved_sections || jsonb_build_array(
      jsonb_build_object(
        'sectionName', v_section_name,
        'sortOrder', coalesce(nullif(v_section->>'sortOrder', '')::smallint, v_section_sequence),
        'items', v_resolved_section_items
      )
    );
  end loop;

  perform public.save_engineering_project_structure(p_org_id, v_id, v_resolved_sections);

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (p_org_id, 'orders', v_id, 'saved_with_items_and_project', 'acesso-publico', p_order);
  return to_jsonb(v_order);
end;
$function$;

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
  v_standard_preparation_days integer;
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
      organization_id, order_id, order_item_id, unit_sequence, preparation_group_key, preparation_workdays,
      planned_cast_date, planned_cure_start_date, planned_cure_end_date,
      planned_finish_date, planned_end_date, forecast_end_date,
      curing_days, production_minutes_snapshot, status
    ) values (
      p_org_id, p_order_id, item_id, unit_sequence, unit_row->>'preparationGroupKey',
      nullif(unit_row->>'preparationWorkdays', '')::smallint,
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

  -- Forma pronta (026): o grupo de preparação usa um único prazo, e o prazo
  -- curto só vale quando todos os itens do grupo têm forma pronta.
  select e.preparation_workdays into v_standard_preparation_days
  from public.orders o
  join public.engineering_parameter_versions e
    on e.id = o.engineering_parameter_version_id and e.organization_id = o.organization_id
  where o.id = p_order_id and o.organization_id = p_org_id;
  if v_standard_preparation_days is null then
    select e.preparation_workdays into v_standard_preparation_days
    from public.engineering_parameter_versions e
    where e.organization_id = p_org_id order by e.version_number desc limit 1;
  end if;
  v_standard_preparation_days := coalesce(v_standard_preparation_days, 5);
  if exists (
    select 1
    from public.production_orders po
    join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
    where po.organization_id = p_org_id and po.order_id = p_order_id and po.status = 'planned'
    group by coalesce(po.preparation_group_key, po.id::text)
    -- Unidade sem prazo gravado (plano anterior à regra) conta como preparação completa.
    having count(distinct coalesce(po.preparation_workdays, v_standard_preparation_days)) > 1
      or (bool_or(not oi.mold_ready)
        and max(coalesce(po.preparation_workdays, v_standard_preparation_days)) <> v_standard_preparation_days)
  ) then
    raise exception 'A preparação com forma pronta só vale quando todos os itens do mesmo tipo e seção no pedido têm forma pronta.';
  end if;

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
$function$;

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
  v_prep_first date;
  v_prep_last date;
  v_prep_count integer;
  v_preparation_days integer;
  v_ready_preparation_days integer;
  v_unit_preparation_days integer;
  v_unit_mold_ready boolean;
  v_cast_end timestamptz;
  v_version_start time;
  v_finish_date date;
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
  select po.planned_cast_date, po.curing_days, po.production_minutes_snapshot, po.planned_finish_date
  into v_cast_date, v_curing_days, v_production_minutes, v_finish_date
  from public.production_orders po
  where po.organization_id = new.organization_id and po.id = new.production_order_id;

  -- Mesma fonte do simulador: versão de Engenharia do pedido ou, sem vínculo,
  -- a versão atual. A constante casting_start_hour fica só como último recurso.
  select e.preparation_workdays, e.ready_mold_preparation_workdays, e.casting_start_time
  into v_preparation_days, v_ready_preparation_days, v_version_start
  from public.production_orders po join public.orders o on o.id=po.order_id and o.organization_id=po.organization_id
  left join public.engineering_parameter_versions e on e.id=o.engineering_parameter_version_id and e.organization_id=o.organization_id
  where po.id=new.production_order_id and po.organization_id=new.organization_id;
  if v_preparation_days is null then
    select e.preparation_workdays, e.ready_mold_preparation_workdays, e.casting_start_time
    into v_preparation_days, v_ready_preparation_days, v_version_start
    from public.engineering_parameter_versions e
    where e.organization_id=new.organization_id order by e.version_number desc limit 1;
  end if;
  v_preparation_days := coalesce(v_preparation_days,5);
  -- Forma pronta (026): a unidade guarda o prazo usado no plano. O prazo curto
  -- só vale para item com forma pronta; unidades antigas, sem o campo, seguem
  -- a preparação completa da versão de Engenharia.
  select po.preparation_workdays, coalesce(oi.mold_ready, false)
  into v_unit_preparation_days, v_unit_mold_ready
  from public.production_orders po
  left join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
  where po.id = new.production_order_id and po.organization_id = new.organization_id;
  if v_unit_preparation_days is not null and v_unit_preparation_days <> v_preparation_days then
    if v_unit_mold_ready and v_unit_preparation_days = coalesce(v_ready_preparation_days, 1) then
      v_preparation_days := v_unit_preparation_days;
    elsif new.step_kind = 'preparacao' and new.status <> 'cancelled' then
      raise exception 'A preparação desta peça precisa seguir o prazo da Engenharia para forma pronta ou forma nova.';
    end if;
  end if;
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

  -- Toda etapa planejada fica presa às datas previstas da unidade. As
  -- alternativas históricas (constante de minutos, turno inteiro, horas de
  -- cura) serviam só a linhas antigas, que já não são revalidadas quando
  -- apenas o status muda; o plano atual sempre usa os valores da unidade.
  if new.step_kind = 'concretagem' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A concretagem precisa de duração e horários planejados exatos.';
    end if;
    v_step_date := (new.planned_start_at at time zone v_timezone)::date;
    if v_step_date is distinct from v_cast_date
      or (new.planned_start_at at time zone v_timezone)::time <> v_shift_start then
      raise exception 'A concretagem deve começar no início do turno do dia previsto para a unidade.';
    end if;
    select cd.capacity_minutes into v_capacity
    from public.calendar_days cd
    where cd.organization_id = new.organization_id and cd.date = v_step_date
      and cd.is_working = true and cd.capacity_minutes > 0;
    if v_capacity is null then
      raise exception 'A concretagem precisa ocorrer em um dia útil com capacidade no calendário.';
    end if;
    if coalesce(v_production_minutes, 0) < 1 or new.duration_minutes <> v_production_minutes
      or new.duration_minutes > v_capacity then
      raise exception 'A concretagem deve durar os minutos registrados na unidade, dentro da capacidade do turno.';
    end if;
  end if;

  if new.step_kind = 'cura' and new.status <> 'cancelled' then
    if new.duration_minutes is null or new.planned_start_at is null or new.planned_end_at is null then
      raise exception 'A cura precisa de duração e horários planejados exatos.';
    end if;
    if coalesce(v_curing_days, 0) < 1 or new.duration_minutes <> v_curing_days * 1440 then
      raise exception 'A cura deve durar os dias corridos registrados na unidade.';
    end if;
    select cast_step.planned_end_at into v_cast_end
    from public.production_order_steps cast_step
    where cast_step.organization_id = new.organization_id
      and cast_step.production_order_id = new.production_order_id
      and cast_step.step_kind = 'concretagem'
      and cast_step.status <> 'cancelled';
    if v_cast_end is null or new.planned_start_at <> v_cast_end then
      raise exception 'A cura deve começar assim que a concretagem terminar.';
    end if;
  end if;

  if new.step_kind = 'acabamento' and new.planned_start_at is not null
    and new.status <> 'cancelled' then
    if new.duration_minutes is null then
      raise exception 'O acabamento planejado precisa registrar a capacidade do turno.';
    end if;
    v_step_date := (new.planned_start_at at time zone v_timezone)::date;
    if v_step_date is distinct from v_finish_date then
      raise exception 'O acabamento deve ocorrer no dia previsto para a unidade.';
    end if;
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

commit;

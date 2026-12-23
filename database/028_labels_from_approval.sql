begin;

-- 028: a etiqueta de cada peça passa a existir desde a aprovação do pedido.
-- Antes, ela só era gravada quando o pedido era concluído com todas as
-- unidades prontas, e a impressão exigia esse mesmo estado.
--
-- A etiqueta passa a ser identificada pela posição da peça no pedido: o item e
-- o número da unidade. O replanejamento apaga e recria as unidades planejadas
-- com ids novos, mas devolve cada uma à posição que já tinha; a peça nova
-- recebe uma posição nunca usada no item. A fila, o simulador e a atividade do
-- calendário apagam as unidades planejadas antes de recriá-las, mas nenhum
-- deles apaga etiquetas: a etiqueta é o registro dessa posição. Assim a
-- etiqueta, suas versões e suas impressões continuam as mesmas, e a de uma peça
-- retirada não volta a valer. A coluna production_order_id das tabelas de
-- etiqueta vira só o identificador da etiqueta (o id da unidade que a criou) e
-- deixa de apontar para production_orders.
--
-- Peça retirada, ou que sobra quando a quantidade do item diminui: a etiqueta é
-- anulada (voided_at), sai da lista e não pode mais ser impressa, mas as versões
-- e as impressões ficam no banco, e a posição não volta a ser usada no item.
-- Peça que ficou fora do plano por falta de capacidade continua no pedido: a
-- etiqueta dela continua valendo, fica fora da lista enquanto a peça não tem
-- unidade programada e volta com ela à mesma posição. Uma mudança real no
-- conteúdo cria a versão N + 1, como antes. Mudanças no pedido, no item ou nas
-- notas da unidade sincronizam na hora; mudanças no cadastro de cliente, obra
-- ou peça entram na próxima sincronização do pedido (aprovação, início,
-- atraso ou conclusão).

-- 1. Posição da peça em cada etiqueta já gravada.
alter table public.production_labels
  add column if not exists order_item_id uuid,
  add column if not exists unit_sequence integer;

update public.production_labels l
set order_item_id = po.order_item_id, unit_sequence = po.unit_sequence
from public.production_orders po
where po.organization_id = l.organization_id and po.id = l.production_order_id
  and (l.order_item_id is null or l.unit_sequence is null);

do $guard$
begin
  if exists (select 1 from public.production_labels l
    where l.order_item_id is null or l.unit_sequence is null) then
    raise exception '028: existe etiqueta sem unidade de produção correspondente. Nada foi alterado.';
  end if;
  if exists (select 1 from public.production_labels l
    group by l.organization_id, l.order_item_id, l.unit_sequence having count(*) > 1) then
    raise exception '028: existem duas etiquetas para a mesma unidade do mesmo item. Nada foi alterado.';
  end if;
end;
$guard$;

alter table public.production_labels
  alter column order_item_id set not null,
  alter column unit_sequence set not null;
alter table public.production_labels
  add constraint production_labels_unit_sequence_check check (unit_sequence > 0);
create unique index production_labels_item_unit_idx
  on public.production_labels (organization_id, order_item_id, unit_sequence);

-- Peça que saiu do pedido: a etiqueta fica no histórico, anulada.
alter table public.production_labels add column if not exists voided_at timestamptz;
comment on column public.production_labels.voided_at is
  'Quando a peça desta etiqueta saiu do pedido (retirada ou redução da quantidade do item). Vazio: a etiqueta vale.';

-- 2. A etiqueta deixa de depender da linha da unidade. As chaves para pedidos,
-- versões e impressões continuam.
do $drop$
declare v_constraint record;
begin
  for v_constraint in
    select c.conrelid::regclass as table_name, c.conname
    from pg_catalog.pg_constraint c
    where c.contype = 'f' and c.confrelid = 'public.production_orders'::regclass
      and c.conrelid in ('public.production_labels'::regclass,
        'public.production_label_versions'::regclass)
  loop
    execute pg_catalog.format('alter table %s drop constraint %I',
      v_constraint.table_name, v_constraint.conname);
  end loop;
end;
$drop$;

-- 3. Cria ou sincroniza as etiquetas das peças ativas de um pedido aprovado;
-- com p_unit_id, só a dessa unidade. Pedido em orçamento, cancelado, entregue
-- ou inativo não muda e devolve 0. Repetir a chamada sem mudança de conteúdo
-- não cria versão.
create or replace function public.sync_production_labels(
  p_org_id uuid, p_order_id uuid, p_unit_id uuid
)
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  v_order public.orders;
  v_label record;
  v_current public.production_labels;
  v_label_id uuid;
  v_version integer;
  v_count integer := 0;
begin
  -- Pedido antes das etiquetas, na mesma ordem da impressão.
  select * into v_order from public.orders o
  where o.organization_id = p_org_id and o.id = p_order_id
  for no key update;
  if not found or not v_order.is_active
    or v_order.status not in ('aprovado', 'em_producao', 'atrasado', 'concluido') then
    return 0;
  end if;

  for v_label in
    select po.id as unit_id, po.order_item_id, po.unit_sequence, po.order_id,
      left(concat_ws('-', coalesce(nullif(o.order_number, ''), left(o.id::text, 8)),
        'I' || lpad(oi.sequence::text, 2, '0'),
        coalesce(nullif(pt.code, ''), 'PECA'), lpad(po.unit_sequence::text, 3, '0')), 180) as label_code,
      coalesce(nullif(o.order_number, ''), left(o.id::text, 8)) as order_number,
      coalesce(nullif(pt.code, ''), 'PECA') as piece_code,
      pt.name as piece_name,
      coalesce(nullif(c.name, ''), 'Cliente não informado') as client_name,
      left(concat_ws(E'\n',
        'Pedido: ' || coalesce(nullif(o.order_number, ''), left(o.id::text, 8)),
        case when w.id is not null then 'Obra: ' || concat_ws(' · ', nullif(w.work_number, ''), nullif(w.name, '')) end,
        'Peça: ' || concat_ws(' · ', nullif(pt.code, ''), nullif(pt.name, '')),
        case when pt.dimension_x_cm is not null and pt.dimension_y_cm is not null and pt.dimension_z_cm is not null
          then 'Medidas: ' || pt.dimension_x_cm || ' × ' || pt.dimension_y_cm || ' × ' || pt.dimension_z_cm || ' cm' end,
        case when pt.volume_m3 is not null then 'Volume: ' || pt.volume_m3 || ' m³' end,
        case when pt.weight_kg is not null then 'Peso: ' || pt.weight_kg || ' kg' end,
        case when nullif(o.observations, '') is not null then 'Pedido: ' || o.observations end,
        case when nullif(oi.observations, '') is not null then 'Item: ' || oi.observations end,
        case when nullif(po.notes, '') is not null then 'Produção: ' || po.notes end
      ), 500) as observations
    from public.production_orders po
    join public.orders o on o.id = po.order_id and o.organization_id = po.organization_id
    join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
    join public.piece_types pt on pt.id = oi.piece_type_id and pt.organization_id = po.organization_id
    left join public.clients c on c.id = o.client_id and c.organization_id = po.organization_id
    left join public.works w on w.id = o.work_id and w.organization_id = po.organization_id
    where po.organization_id = p_org_id and po.order_id = p_order_id
      and (p_unit_id is null or po.id = p_unit_id)
      and po.status not in ('cancelled', 'scrapped')
    order by po.order_item_id, po.unit_sequence
  loop
    select * into v_current from public.production_labels l
    where l.organization_id = p_org_id and l.order_item_id = v_label.order_item_id
      and l.unit_sequence = v_label.unit_sequence
    for update;

    -- Etiqueta anulada não volta a valer nem ganha versão nova.
    if found and v_current.voided_at is not null then
      continue;
    end if;

    if not found then
      -- O id da unidade vira o id da etiqueta. Se ele já identifica outra
      -- etiqueta (a unidade mudou de número), a nova recebe um id próprio.
      v_label_id := v_label.unit_id;
      if exists (select 1 from public.production_labels l
          where l.production_order_id = v_label_id)
        or exists (select 1 from public.production_label_versions v
          where v.organization_id = p_org_id and v.production_order_id = v_label_id) then
        v_label_id := pg_catalog.gen_random_uuid();
      end if;
      insert into public.production_label_versions (
        organization_id, production_order_id, order_id, version_number,
        label_code, order_number, piece_code, piece_name, client_name,
        observations, generated_at
      ) values (
        p_org_id, v_label_id, v_label.order_id, 1,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations, pg_catalog.now()
      );
      insert into public.production_labels (
        production_order_id, organization_id, order_id, order_item_id, unit_sequence,
        label_code, order_number, piece_code, piece_name, client_name, observations,
        version_number, generated_at
      ) values (
        v_label_id, p_org_id, v_label.order_id, v_label.order_item_id, v_label.unit_sequence,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations,
        1, pg_catalog.now()
      );
      v_count := v_count + 1;
    elsif row(v_current.order_id, v_current.label_code, v_current.order_number,
        v_current.piece_code, v_current.piece_name, v_current.client_name,
        v_current.observations)
      is distinct from row(v_label.order_id, v_label.label_code, v_label.order_number,
        v_label.piece_code, v_label.piece_name, v_label.client_name,
        v_label.observations) then
      v_version := v_current.version_number + 1;
      insert into public.production_label_versions (
        organization_id, production_order_id, order_id, version_number,
        label_code, order_number, piece_code, piece_name, client_name,
        observations, generated_at
      ) values (
        p_org_id, v_current.production_order_id, v_label.order_id, v_version,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations, pg_catalog.now()
      );
      update public.production_labels set
        order_id = v_label.order_id,
        label_code = v_label.label_code,
        order_number = v_label.order_number,
        piece_code = v_label.piece_code,
        piece_name = v_label.piece_name,
        client_name = v_label.client_name,
        observations = v_label.observations,
        version_number = v_version,
        generated_at = pg_catalog.now()
      where organization_id = p_org_id
        and production_order_id = v_current.production_order_id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$function$;
revoke all on function public.sync_production_labels(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.sync_production_labels(uuid, uuid, uuid) to service_role;

-- Mesmo nome e assinatura de antes: agora sincroniza o pedido aprovado em vez
-- de exigir a conclusão.
create or replace function public.ensure_order_labels(p_org_id uuid, p_order_id uuid)
returns integer language plpgsql security definer set search_path = '' as $function$
begin
  return public.sync_production_labels(p_org_id, p_order_id, null);
end;
$function$;
revoke all on function public.ensure_order_labels(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ensure_order_labels(uuid, uuid) to service_role;

create or replace function public.ensure_unit_label(p_org_id uuid, p_unit_id uuid)
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  v_order_id uuid;
begin
  select po.order_id into v_order_id from public.production_orders po
  where po.organization_id = p_org_id and po.id = p_unit_id;
  if v_order_id is null then
    return 0;
  end if;
  return public.sync_production_labels(p_org_id, v_order_id, p_unit_id);
end;
$function$;
revoke all on function public.ensure_unit_label(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ensure_unit_label(uuid, uuid) to service_role;

-- 4. Gatilhos. A conclusão continua protegida por trg_guard_completed_order.
drop trigger if exists trg_generate_labels_on_order_completion on public.orders;
drop function if exists public.generate_labels_on_order_completion();

create or replace function public.sync_order_labels_on_change()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if new.is_active and new.status in ('aprovado', 'em_producao', 'atrasado', 'concluido')
    and (old.status is distinct from new.status
      or old.is_active is distinct from new.is_active
      or old.client_id is distinct from new.client_id
      or old.work_id is distinct from new.work_id
      or old.order_number is distinct from new.order_number
      or old.observations is distinct from new.observations) then
    perform public.ensure_order_labels(new.organization_id, new.id);
  end if;
  return new;
end;
$function$;
revoke all on function public.sync_order_labels_on_change() from public, anon, authenticated;
create trigger trg_sync_order_labels
after update of status, is_active, client_id, work_id, order_number, observations on public.orders
for each row execute function public.sync_order_labels_on_change();

-- A unidade nova de um pedido aprovado ganha a etiqueta; a recriada pelo
-- replanejamento reencontra a sua pelo item e pelo número.
create or replace function public.sync_unit_label_on_change()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'INSERT' then
    perform public.ensure_unit_label(new.organization_id, new.id);
  elsif old.order_item_id is distinct from new.order_item_id
    or old.unit_sequence is distinct from new.unit_sequence
    or old.notes is distinct from new.notes then
    perform public.ensure_unit_label(new.organization_id, new.id);
  end if;
  return new;
end;
$function$;
revoke all on function public.sync_unit_label_on_change() from public, anon, authenticated;
create trigger trg_sync_unit_label
after insert or update of order_item_id, unit_sequence, notes on public.production_orders
for each row execute function public.sync_unit_label_on_change();

create or replace function public.sync_item_labels_on_change()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if old.piece_type_id is distinct from new.piece_type_id
    or old.sequence is distinct from new.sequence
    or old.observations is distinct from new.observations then
    perform public.ensure_order_labels(new.organization_id, new.order_id);
  end if;
  return new;
end;
$function$;
revoke all on function public.sync_item_labels_on_change() from public, anon, authenticated;
create trigger trg_sync_item_labels
after update of piece_type_id, sequence, observations on public.order_items
for each row execute function public.sync_item_labels_on_change();

-- 5. Impressão desde a aprovação. A etiqueta precisa estar na versão atual, não
-- estar anulada e ter uma peça ativa na mesma posição do pedido; a conclusão não
-- é mais exigida.
-- Bloqueios: trava da fábrica compartilhada, pedido e etiqueta, na ordem da
-- sincronização. A unidade é só conferida, sem bloqueio, porque o
-- replanejamento a apaga e recria.
CREATE OR REPLACE FUNCTION public.record_production_label_prints(p_org_id uuid, p_labels jsonb, p_idempotency_key uuid, p_actor_label text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entry jsonb;
  v_label_id uuid;
  v_version integer;
  v_order_id uuid;
  v_item_id uuid;
  v_sequence integer;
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
    v_label_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    if v_label_id = any(v_ids) then
      raise exception 'A lista contém a mesma unidade mais de uma vez.' using errcode = '22023';
    end if;
    v_ids := pg_catalog.array_append(v_ids, v_label_id);
    v_versions := pg_catalog.array_append(v_versions, v_version);
  end loop;

  select pg_catalog.md5(p_org_id::text || E'\n' || v_actor || E'\n' ||
    coalesce(pg_catalog.string_agg(x.unit_id::text || ':' || x.version_number::text,
      E'\n' order by x.unit_id), ''))
  into v_fingerprint
  from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number);

  -- O replanejamento trava vários pedidos e etiquetas em ordem qualquer, depois
  -- da trava exclusiva da fábrica. A mesma trava, compartilhada, faz a
  -- impressão esperar a confirmação em curso em vez de disputar linhas com ela.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_org_id::text || ':' || p_idempotency_key::text, 0)
  );

  for v_candidate_order_id in
    select distinct l.order_id
    from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number)
    join public.production_labels l on l.production_order_id = x.unit_id
      and l.version_number = x.version_number and l.organization_id = p_org_id
    order by l.order_id
  loop
    select o.id into v_order_id from public.orders o
    where o.organization_id = p_org_id and o.id = v_candidate_order_id
      and o.is_active and o.status in ('aprovado', 'em_producao', 'atrasado', 'concluido', 'entregue')
    for share;
    if not found then
      raise exception 'As etiquetas exigem um pedido aprovado e ativo.' using errcode = '23514';
    end if;
  end loop;

  -- Mantém cada versão bloqueada até terminar o registro.
  for v_entry in
    select pg_catalog.jsonb_build_object('productionOrderId', x.unit_id,
      'versionNumber', x.version_number)
    from rows from (pg_catalog.unnest(v_ids), pg_catalog.unnest(v_versions)) as x(unit_id, version_number)
    order by x.unit_id
  loop
    v_label_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    select l.order_id, l.order_item_id, l.unit_sequence
      into v_order_id, v_item_id, v_sequence
    from public.production_labels l
    where l.organization_id = p_org_id and l.production_order_id = v_label_id
      and l.version_number = v_version and l.voided_at is null
    for share;
    if not found or not exists (select 1 from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = v_order_id
        and po.order_item_id = v_item_id and po.unit_sequence = v_sequence
        and po.status not in ('cancelled', 'scrapped')) then
      raise exception 'A etiqueta não é a versão atual de uma peça ativa do pedido.' using errcode = '23514';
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
    v_label_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    insert into public.production_label_print_events (
      organization_id, production_order_id, version_number,
      idempotency_key, request_fingerprint, printed_by
    ) values (p_org_id, v_label_id, v_version,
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

-- 6. Confirmação do plano: igual à da 026, mas a unidade recriada pelo
-- replanejamento volta à posição que já tinha no item, e a peça nova recebe uma
-- posição nunca usada. Sem isso, o plano renumeraria as peças de 1 a N depois
-- de uma retirada: a etiqueta da peça retirada voltaria a valer e a de uma peça
-- que ficou no pedido deixaria de valer.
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
  v_positions jsonb;
  v_max_used jsonb;
  v_live_count integer;
  v_position integer;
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

  -- 028: a posição de cada peça no item é a identidade da etiqueta. O plano
  -- numera as unidades de 1 a N; aqui a k-ésima unidade do plano recebe a
  -- k-ésima posição válida do item, e as que sobram recebem posições novas,
  -- acima da maior já usada por unidade ou etiqueta. O replanejamento não troca
  -- a etiqueta de uma peça e nunca reaproveita a de uma peça retirada.
  -- A fila, o simulador e a atividade do calendário apagam as unidades
  -- planejadas antes de chamar esta função, mas não as etiquetas. Por isso a
  -- posição válida é a de uma etiqueta não anulada ou a de uma unidade ativa.
  select coalesce(jsonb_object_agg(x.item_id, x.positions), '{}'::jsonb) into v_positions
  from (
    select p.item_id, jsonb_agg(p.pos order by p.pos) as positions
    from (
      select l.order_item_id::text as item_id, l.unit_sequence as pos
      from public.production_labels l
      where l.organization_id = p_org_id and l.order_id = p_order_id
        and l.voided_at is null
      union
      select po.order_item_id::text, po.unit_sequence
      from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = p_order_id
        and po.status not in ('cancelled', 'scrapped')
    ) p
    group by p.item_id
  ) x;
  select coalesce(jsonb_object_agg(y.item_id, y.max_position), '{}'::jsonb) into v_max_used
  from (
    select u.item_id::text as item_id, max(u.pos) as max_position
    from (
      select po.order_item_id as item_id, po.unit_sequence as pos
      from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = p_order_id
      union all
      select l.order_item_id, l.unit_sequence
      from public.production_labels l
      where l.organization_id = p_org_id and l.order_id = p_order_id
    ) u
    group by u.item_id
  ) y;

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
    v_live_count := coalesce(jsonb_array_length(v_positions -> item_id::text), 0);
    if unit_sequence <= v_live_count then
      v_position := ((v_positions -> item_id::text) ->> (unit_sequence - 1))::integer;
    else
      v_position := coalesce((v_max_used ->> item_id::text)::integer, 0) + unit_sequence - v_live_count;
    end if;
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
      p_org_id, p_order_id, item_id, v_position, unit_row->>'preparationGroupKey',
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

  -- A k-ésima posição válida do item é a k-ésima peça dele. Se o item tem mais
  -- posições válidas do que peças, a quantidade foi reduzida sem retirada: as
  -- posições além da quantidade são anuladas e não voltam a ser usadas. A peça
  -- que só ficou fora deste plano por falta de capacidade continua no pedido;
  -- a etiqueta dela continua valendo e volta à mesma posição no próximo plano.
  update public.production_labels l set voided_at = pg_catalog.now()
  from public.order_items oi
  cross join lateral pg_catalog.jsonb_array_elements_text(
    coalesce(v_positions -> oi.id::text, '[]'::jsonb)
  ) with ordinality as valid_position(value, position_rank)
  where oi.organization_id = p_org_id and oi.order_id = p_order_id
    and valid_position.position_rank > oi.quantity
    and l.organization_id = p_org_id and l.order_id = p_order_id
    and l.order_item_id = oi.id and l.unit_sequence = valid_position.value::integer
    and l.voided_at is null;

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
revoke all on function public.commit_order_plan(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_order_plan(uuid, uuid, jsonb) to service_role;

-- 7. Retirada: igual à da 022, sem a trava de etiqueta. A etiqueta da peça
-- retirada é anulada. A etiqueta da peça
-- retirada sai da lista; versões e impressões ficam no histórico.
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
  -- Mesma ordem de bloqueios da confirmação da fila: fábrica antes das linhas.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text,0));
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
    or v_order.status in ('concluido', 'entregue', 'cancelado') then
    raise exception 'Somente uma unidade planejada ou em produção pode ser retirada.' using errcode = '23514';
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

  -- A preparação é do grupo. Se a unidade que a carrega sair, transfere o
  -- registro para a próxima unidade do mesmo grupo antes da retirada/cascata.
  declare
    v_preparation_id uuid;
    v_target_unit uuid;
    v_target_steps_before jsonb;
  begin
    select s.id into v_preparation_id from public.production_order_steps s
    where s.organization_id=p_org_id and s.production_order_id=p_unit_id and s.step_kind='preparacao';
    if v_preparation_id is not null and v_unit.preparation_group_key is not null then
      select po.id into v_target_unit from public.production_orders po
      where po.organization_id=p_org_id and po.order_id=v_unit.order_id and po.id<>p_unit_id
        and po.preparation_group_key=v_unit.preparation_group_key and po.status not in ('cancelled','scrapped')
      order by po.unit_sequence,po.id limit 1 for update;
      if v_target_unit is not null then
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) order by s.sequence) into v_target_steps_before
          from public.production_order_steps s where s.organization_id=p_org_id and s.production_order_id=v_target_unit;
        update public.production_order_steps set sequence=sequence+100 where organization_id=p_org_id and production_order_id=v_target_unit;
        update public.production_order_steps set sequence=sequence-99 where organization_id=p_org_id and production_order_id=v_target_unit;
        update public.production_order_steps set production_order_id=v_target_unit,sequence=1
          where organization_id=p_org_id and id=v_preparation_id;
        insert into public.audit_logs(organization_id,entity_name,entity_id,action,payload)
        values(p_org_id,'production_order_steps',v_preparation_id,'shared_preparation_transferred',
          pg_catalog.jsonb_build_object('fromUnitId',p_unit_id,'toUnitId',v_target_unit,'targetStepsBefore',v_target_steps_before));
      end if;
    end if;
  end;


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

  -- A etiqueta da peça retirada é anulada: sai da lista, não pode ser impressa
  -- e a posição não volta a ser usada. Versões e impressões ficam no histórico.
  update public.production_labels l set voided_at = pg_catalog.now()
  where l.organization_id = p_org_id and l.order_item_id = v_item.id
    and l.unit_sequence = v_unit.unit_sequence and l.voided_at is null;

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
revoke all on function public.withdraw_production_unit(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.withdraw_production_unit(uuid, uuid, uuid) to service_role;

-- 8. Pedidos aprovados, atrasados ou em produção recebem as etiquetas agora.
-- Concluídos e entregues já têm as suas e não ganham versão nova aqui. Antes
-- da 028 a etiqueta apontava para a própria unidade e a retirada era recusada
-- para unidade com etiqueta; se ainda assim houver etiqueta de unidade
-- retirada sem outra peça ativa na mesma posição, ela fica anulada.
do $backfill$
declare v_order record;
begin
  for v_order in
    select o.organization_id, o.id from public.orders o
    where o.is_active and o.status in ('aprovado', 'em_producao', 'atrasado')
    order by o.organization_id, o.id
  loop
    perform public.ensure_order_labels(v_order.organization_id, v_order.id);
  end loop;
  update public.production_labels l set voided_at = pg_catalog.now()
  from public.production_orders po
  where l.voided_at is null and po.organization_id = l.organization_id
    and po.id = l.production_order_id and po.status = 'cancelled'
    and not exists (
      select 1 from public.production_orders live
      where live.organization_id = l.organization_id and live.order_item_id = l.order_item_id
        and live.unit_sequence = l.unit_sequence and live.status <> 'cancelled'
    );
end;
$backfill$;

commit;

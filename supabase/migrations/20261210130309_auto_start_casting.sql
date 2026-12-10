begin;

-- Uma etapa iniciada tem começo real e ainda não tem fim real.
do $$ declare item record;
begin
  for item in select conname from pg_catalog.pg_constraint
    where conrelid='public.production_order_steps'::regclass and contype='c'
      and pg_catalog.regexp_replace(pg_catalog.lower(pg_catalog.pg_get_expr(conbin,conrelid)), '[[:space:]()]','','g')
        in ('actual_start_atisnull=actual_end_atisnull','actual_end_atisnull=actual_start_atisnull')
  loop execute pg_catalog.format('alter table public.production_order_steps drop constraint %I',item.conname); end loop;
end; $$;
alter table public.production_order_steps add constraint production_order_steps_actual_end_requires_start
  check (actual_end_at is null or actual_start_at is not null);

-- Entrar em concretagem é um início real, sem concluir a etapa automaticamente.
create or replace function public.start_ready_casting(p_org_id uuid, p_order_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_started integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prelux-casting:' || p_order_id::text,0));
  update public.production_order_steps s set status='in_progress',
    actual_start_at=coalesce(s.actual_start_at,pg_catalog.now())
  from public.production_orders po join public.orders o on o.id=po.order_id and o.organization_id=po.organization_id
  where s.organization_id=p_org_id and s.production_order_id=po.id
    and po.organization_id=p_org_id and po.order_id=p_order_id
    and o.status in ('aprovado','em_producao','atrasado') and po.status in ('planned','in_progress')
    and s.step_kind='concretagem' and s.status='planned'
    and exists(select 1 from public.production_orders prepared join public.production_order_steps prep
      on prep.production_order_id=prepared.id and prep.organization_id=prepared.organization_id
      where prepared.organization_id=p_org_id and prepared.order_id=p_order_id
        and prepared.status not in ('cancelled','scrapped') and prep.step_kind='preparacao' and prep.status='done'
        and (prepared.id=po.id or (po.preparation_group_key is not null
          and prepared.preparation_group_key=po.preparation_group_key)))
    and not exists(select 1 from public.production_order_steps prior
      where prior.organization_id=p_org_id and prior.production_order_id=po.id
        and prior.sequence<s.sequence and prior.status<>'done')
    and (po.preparation_group_key is null or not exists(
      select 1 from public.production_orders shared join public.production_order_steps prep
        on prep.production_order_id=shared.id and prep.organization_id=shared.organization_id
      where shared.organization_id=p_org_id and shared.order_id=p_order_id
        and shared.preparation_group_key=po.preparation_group_key
        and shared.status not in ('cancelled','scrapped')
        and prep.step_kind='preparacao' and prep.status not in ('done','cancelled')
    ));
  get diagnostics v_started=row_count;
  if v_started>0 then
    update public.production_orders po set status='in_progress'
    where po.organization_id=p_org_id and po.order_id=p_order_id and po.status='planned'
      and exists(select 1 from public.production_order_steps s where s.organization_id=p_org_id
        and s.production_order_id=po.id and s.step_kind='concretagem' and s.status='in_progress');
    update public.production_schedules ps set status='in_progress'
    where ps.organization_id=p_org_id and ps.order_id=p_order_id and ps.status='planned'
      and exists(select 1 from public.production_orders po join public.production_order_steps s
        on s.production_order_id=po.id and s.organization_id=po.organization_id
        where po.organization_id=p_org_id and po.order_item_id=ps.order_item_id
          and po.planned_cast_date=ps.work_date and s.step_kind='concretagem' and s.status='in_progress');
    update public.orders set status='em_producao'
    where organization_id=p_org_id and id=p_order_id and status in ('aprovado','atrasado');
  end if;
  return v_started;
end; $$;
revoke all on function public.start_ready_casting(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_ready_casting(uuid,uuid) to service_role;

create or replace function public.auto_start_casting_after_step()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_order_id uuid;
begin
  if new.step_kind='preparacao' and new.status='done' then
    select order_id into v_order_id from public.production_orders
    where organization_id=new.organization_id and id=new.production_order_id;
    perform public.start_ready_casting(new.organization_id,v_order_id);
  end if;
  return new;
end; $$;
revoke all on function public.auto_start_casting_after_step() from public,anon,authenticated;
create trigger auto_start_casting_after_step after insert or update of status on public.production_order_steps
for each row execute function public.auto_start_casting_after_step();

-- Aplica também às unidades já encaminhadas para concretagem antes da mudança.
do $$ declare item record;
begin
  for item in select distinct po.organization_id,po.order_id from public.production_orders po
    join public.production_order_steps s on s.production_order_id=po.id and s.organization_id=po.organization_id
    where po.status in ('planned','in_progress') and s.step_kind='concretagem' and s.status='planned'
  loop perform public.start_ready_casting(item.organization_id,item.order_id); end loop;
end; $$;
commit;

begin;

-- Endurece a validação das etapas planejadas (revisão de 10/12/2026).
--
-- Antes, uma concretagem com a duração igual à constante casting_duration_minutes
-- era aceita em qualquer dia e horário, e uma cura com a duração igual a
-- curing_duration_hours podia começar a qualquer momento. O acabamento também
-- não estava preso ao dia previsto da unidade.
--
-- Agora, em toda gravação ou mudança de plano de uma etapa:
-- - concretagem: começa no início do turno (versão de Engenharia) do dia previsto
--   da unidade, em dia útil, e dura exatamente os minutos congelados da unidade,
--   dentro da capacidade do dia;
-- - cura: dura os dias corridos da unidade e começa quando a concretagem termina;
-- - acabamento: ocorre no dia previsto da unidade, ocupando o turno útil.
--
-- Linhas históricas não são afetadas: desde 20261210160000 a validação só roda
-- quando o plano da etapa muda, não quando apenas o status é atualizado.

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

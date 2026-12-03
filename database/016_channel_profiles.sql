-- Calhas: seis perfis de seção constante; geometria em cm, volume final em m³.
-- Reaproveita mold_catalog, molds, piece_types e piece_type_molds.
alter table public.piece_types drop constraint piece_types_piece_kind_check;
alter table public.piece_types add constraint piece_types_piece_kind_check
  check (piece_kind is null or piece_kind in ('braco','pilar','viga','placa','calha'));
alter table public.mold_catalog drop constraint mold_catalog_mold_type_check;
alter table public.mold_catalog add constraint mold_catalog_mold_type_check
  check (mold_type in ('LEITO','LATERAL','BRACO','CALHA'));
alter table public.mold_catalog add column if not exists channel_geometry jsonb;
grant insert on public.mold_catalog to service_role;
alter table public.piece_type_molds drop constraint piece_type_molds_role_check;
alter table public.piece_type_molds add constraint piece_type_molds_role_check check(role in ('braco','leito','lateral','calha'));
alter table public.piece_type_molds drop constraint piece_type_molds_check;
alter table public.piece_type_molds add constraint piece_type_molds_check check
  ((role='braco' and catalog_code like 'BRACO_%') or (role='leito' and catalog_code like 'LEITO_%')
    or (role='lateral' and catalog_code like 'LATERAL_%') or (role='calha' and catalog_code like 'CALHA_%'));

create or replace function public.calculate_channel_metrics(p_geometry jsonb, p_density numeric default 2500)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  g jsonb := p_geometry;
  profile text := g->>'profile';
  keys text[]; k text; n numeric; canonical jsonb;
  len numeric; b numeric; h numeric; bi numeric; hi numeric; bottom numeric; bottom_i numeric;
  area numeric; outside numeric; inside numeric; vol numeric;
begin
  if jsonb_typeof(g) is distinct from 'object' or p_density::text in ('NaN','Infinity','-Infinity') or p_density is null or p_density <= 0 or p_density > 1000000 then
    raise exception 'Geometria ou densidade da calha inválida.';
  end if;
  if profile in ('u_retangular','semieliptica','v') then
    keys := array['lengthCm','outerTopWidthCm','outerHeightCm','innerTopWidthCm','innerHeightCm'];
  elsif profile='trapezoidal' then
    keys := array['lengthCm','outerTopWidthCm','outerHeightCm','innerTopWidthCm','innerHeightCm','outerBottomWidthCm','innerBottomWidthCm'];
  elsif profile='semicircular' then keys := array['lengthCm','outerRadiusCm','innerRadiusCm'];
  elsif profile='personalizada' then keys := array['lengthCm','outerTopWidthCm','outerHeightCm','netAreaCm2'];
  else raise exception 'Selecione um perfil válido de calha.'; end if;
  canonical := jsonb_build_object('profile',profile);
  foreach k in array keys loop
    n := nullif(g->>k,'')::numeric;
    if n is null or n::text in ('NaN','Infinity','-Infinity') or n > 1000000
      or n < 0 or (n=0 and k not in ('outerBottomWidthCm','innerBottomWidthCm')) then
      raise exception 'Medida da calha inválida: %.',k;
    end if;
    canonical := canonical || jsonb_build_object(k,n);
  end loop;
  len := (canonical->>'lengthCm')::numeric;
  if profile='personalizada' then
    area := (canonical->>'netAreaCm2')::numeric;
    if area > (canonical->>'outerTopWidthCm')::numeric * (canonical->>'outerHeightCm')::numeric then
      raise exception 'A área líquida não pode ultrapassar a área externa da seção.';
    end if;
  elsif profile='semicircular' then
    b := (canonical->>'outerRadiusCm')::numeric; bi := (canonical->>'innerRadiusCm')::numeric;
    if bi>=b then raise exception 'O raio interno precisa ser menor que o externo.'; end if;
    outside := pi()::numeric*b*b/2; inside := pi()::numeric*bi*bi/2; area:=outside-inside;
  else
    b := (canonical->>'outerTopWidthCm')::numeric; h := (canonical->>'outerHeightCm')::numeric;
    bi := (canonical->>'innerTopWidthCm')::numeric; hi := (canonical->>'innerHeightCm')::numeric;
    if bi>=b or hi>=h then raise exception 'As medidas internas precisam ser menores que as externas.'; end if;
    if profile='u_retangular' then outside:=b*h; inside:=bi*hi;
    elsif profile='semieliptica' then outside:=pi()::numeric*b*h/4; inside:=pi()::numeric*bi*hi/4;
    else
      bottom := case when profile='v' then 0 else (canonical->>'outerBottomWidthCm')::numeric end;
      bottom_i := case when profile='v' then 0 else (canonical->>'innerBottomWidthCm')::numeric end;
      if bottom>b or bottom_i>bi or bottom_i>=b+(bottom-b)*hi/h then raise exception 'O vão interno não cabe na seção externa.'; end if;
      outside:=(b+bottom)*h/2; inside:=(bi+bottom_i)*hi/2;
    end if;
    area:=outside-inside;
  end if;
  vol:=area*len/1000000;
  if vol<=0 then raise exception 'O volume de concreto deve ser positivo.'; end if;
  return jsonb_build_object('geometry',canonical,'profile',profile,'areaCm2',area,
    'volumeCm3',area*len,'volumeM3',vol,'weightKg',vol*p_density,'densityKgM3',p_density);
end; $$;
revoke all on function public.calculate_channel_metrics(jsonb,numeric) from public,anon,authenticated;
grant execute on function public.calculate_channel_metrics(jsonb,numeric) to service_role;

-- Inclui a regra de vínculo da calha sem alterar as regras existentes.
create or replace function public.validate_piece_type_mold_role()
returns trigger language plpgsql set search_path = 'public','pg_temp' as $$
declare kind text;
begin
  select piece_kind into kind from public.piece_types where organization_id=new.organization_id and id=new.piece_type_id;
  if not found or kind is null then raise exception 'Tipo de peça não encontrado nesta unidade.'; end if;
  if (new.role='braco' and kind<>'braco') or (new.role in ('leito','lateral') and kind not in ('pilar','viga'))
    or (new.role='calha' and kind<>'calha') or kind='placa' then raise exception 'Forma incompatível com o tipo de peça.'; end if;
  return new;
end; $$;

-- A geometria de uma forma de calha é imutável: outra seção exige outro cadastro.
create or replace function public.guard_channel_geometry()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.channel_geometry is distinct from old.channel_geometry then raise exception 'Cadastre outra forma para modificar o perfil ou as medidas da calha.'; end if;
  return new;
end; $$;
create trigger guard_channel_geometry before update on public.mold_catalog for each row execute function public.guard_channel_geometry();

create or replace function public.save_channel_mold(p_org_id uuid,p_geometry jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_variable
declare metrics jsonb; g jsonb; code text; label text; mold public.molds;
begin
  if not exists(select 1 from public.organizations where id=p_org_id) then raise exception 'Unidade inexistente.'; end if;
  metrics:=public.calculate_channel_metrics(p_geometry); g:=metrics->'geometry';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('calha:'||g::text)::bigint);
  select c.code into code from public.mold_catalog c where c.mold_type='CALHA' and c.channel_geometry=g limit 1;
  label:='Calha '||replace(g->>'profile','_',' ')||' · '||coalesce(g->>'outerTopWidthCm',((g->>'outerRadiusCm')::numeric*2)::text)||' × '||coalesce(g->>'outerHeightCm',g->>'outerRadiusCm')||' × '||(g->>'lengthCm')||' cm';
  label:=label || case
    when g->>'profile'='semicircular' then ' · raio interno '||(g->>'innerRadiusCm')||' cm'
    when g->>'profile'='personalizada' then ' · área líquida '||(g->>'netAreaCm2')||' cm²'
    else ' · vão '||(g->>'innerTopWidthCm')||' × '||(g->>'innerHeightCm')||' cm' end
    || case when g->>'profile'='trapezoidal' then ' · bases inferiores '||(g->>'outerBottomWidthCm')||' / '||(g->>'innerBottomWidthCm')||' cm' else '' end;
  if code is null then
    code:='CALHA_'||replace(gen_random_uuid()::text,'-','');
    insert into public.mold_catalog(code,mold_type,measure_label,sort_order,channel_geometry) values(code,'CALHA',label,1000,g);
  end if;
  if exists(select 1 from public.molds m where m.organization_id=p_org_id and m.catalog_code=code and m.status='ativo') then raise exception 'Já existe uma forma ativa com este perfil e medidas nesta unidade.'; end if;
  insert into public.molds(organization_id,code,name,mold_type,dimensions,catalog_code,status)
    values(p_org_id,code,label,'CALHA',label,code,'ativo') returning * into mold;
  insert into public.piece_type_molds(organization_id,piece_type_id,role,catalog_code)
    select p_org_id,p.id,'calha',code from public.piece_types p
    where p.organization_id=p_org_id and p.piece_kind='calha' and p.custom_fields->'channelGeometry'=g
      and not exists(select 1 from public.piece_type_molds pm where pm.organization_id=p_org_id and pm.piece_type_id=p.id)
    on conflict do nothing;
  insert into public.mold_piece_types(organization_id,mold_id,piece_type_id)
    select p_org_id,mold.id,p.id from public.piece_types p where p.organization_id=p_org_id and p.piece_kind='calha' and p.custom_fields->'channelGeometry'=g on conflict do nothing;
  insert into public.audit_logs(organization_id,entity_name,entity_id,action,actor_label,payload)
    values(p_org_id,'molds',mold.id,'channel_mold_created','acesso-publico',jsonb_build_object('geometry',g,'catalogCode',code));
  perform public.bump_factory_plan_revision(p_org_id);
  return to_jsonb(mold);
end; $$;
revoke all on function public.save_channel_mold(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_channel_mold(uuid,jsonb) to service_role;

create or replace function public.save_channel_piece(p_org_id uuid,p_record jsonb,p_order_id uuid default null,p_quantity integer default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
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
  -- Serializa cadastro da forma e seleção para não perder uma forma criada simultaneamente.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('calha:'||g::text)::bigint);
  select c.code into mold_code from public.mold_catalog c join public.molds m on m.catalog_code=c.code
    where m.organization_id=p_org_id and m.status='ativo' and c.mold_type='CALHA' and c.channel_geometry=g order by c.code limit 1;
  if piece_id is not null then
    select * into piece from public.piece_types where id=piece_id and organization_id=p_org_id and piece_kind='calha' for update;
    if not found then raise exception 'Calha não encontrada.'; end if;
    if exists(select 1 from public.order_items oi where oi.organization_id=p_org_id and oi.piece_type_id=piece_id) then raise exception 'Calha vinculada a pedido mantém suas medidas; cadastre outra peça.'; end if;
    update public.piece_types set name=name,dimension_x_cm=base,dimension_y_cm=(g->>'lengthCm')::numeric,dimension_z_cm=height,
      dimensions=base||' × '||(g->>'lengthCm')||' × '||height||' cm',volume_cm3=(metrics->>'volumeCm3')::numeric,volume_m3=(metrics->>'volumeM3')::numeric,
      weight_kg=(metrics->>'weightKg')::numeric,custom_fields=jsonb_build_object('channelGeometry',g),observations=nullif(p_record->>'observations','') where id=piece_id and organization_id=p_org_id returning * into piece;
    delete from public.piece_type_molds where organization_id=p_org_id and piece_type_id=piece_id;
  else
    code:=public.next_registration_code('piece');
    insert into public.piece_types(organization_id,code,name,piece_kind,dimension_x_cm,dimension_y_cm,dimension_z_cm,dimensions,volume_cm3,volume_m3,weight_kg,production_minutes_per_unit,custom_fields,observations)
      values(p_org_id,code,name,'calha',base,(g->>'lengthCm')::numeric,height,base||' × '||(g->>'lengthCm')||' × '||height||' cm',
        (metrics->>'volumeCm3')::numeric,(metrics->>'volumeM3')::numeric,(metrics->>'weightKg')::numeric,minutes,jsonb_build_object('channelGeometry',g),nullif(p_record->>'observations','')) returning * into piece;
    piece_id:=piece.id;
  end if;
  if mold_code is not null then
    insert into public.piece_type_molds(organization_id,piece_type_id,role,catalog_code) values(p_org_id,piece_id,'calha',mold_code);
  end if;
  delete from public.mold_piece_types where organization_id=p_org_id and piece_type_id=piece_id;
  insert into public.mold_piece_types(organization_id,mold_id,piece_type_id) select p_org_id,m.id,piece_id from public.molds m where m.organization_id=p_org_id and m.catalog_code=mold_code and m.status='ativo' on conflict do nothing;
  if p_order_id is not null then
    select coalesce(max(oi.sequence),0)+1 into seq from public.order_items oi where oi.organization_id=p_org_id and oi.order_id=p_order_id;
    insert into public.order_items(organization_id,order_id,piece_type_id,quantity,production_minutes_snapshot,sequence,observations)
      values(p_org_id,p_order_id,piece_id,p_quantity,minutes,seq,nullif(p_record->>'itemObservations','')) returning id into item_id;
  end if;
  insert into public.audit_logs(organization_id,entity_name,entity_id,action,actor_label,payload)
    values(p_org_id,'piece_types',piece_id,'channel_saved','acesso-publico',jsonb_build_object('geometry',g,'metrics',metrics,'orderId',p_order_id));
  return jsonb_build_object('pieceType',to_jsonb(piece),'pieceName',piece.name,'pieceCode',piece.code,'itemId',item_id,'waitingForMold',mold_code is null);
end; $$;
revoke all on function public.save_channel_piece(uuid,jsonb,uuid,integer) from public,anon,authenticated;
grant execute on function public.save_channel_piece(uuid,jsonb,uuid,integer) to service_role;

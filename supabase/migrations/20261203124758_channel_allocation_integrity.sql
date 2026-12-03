-- Estende a validação existente, preservando horários, posições e históricos.
do $migration$
declare definition text; anchor text := '  elsif v_kind = ''placa'' then'; branch text;
begin
  select pg_get_functiondef('public.validate_allocation_compatibility_and_overlap()'::regprocedure) into definition;
  if strpos(definition, anchor)=0 or strpos(definition,'v_kind = ''calha''')>0 then
    raise exception 'A validação de alocação mudou; revise a migration antes de aplicar.';
  end if;
  branch := $body$
  elsif v_kind = 'calha' then
    if v_position_configuration = 'placa' then raise exception 'Calha exige posição para forma própria; bancada de placa é incompatível.'; end if;
    if (select count(*) from public.piece_type_molds pm where pm.organization_id=new.organization_id and pm.piece_type_id=v_piece_type_id) <> 1
      or not exists (
        select 1 from public.piece_type_molds pm
        join public.mold_catalog c on c.code=pm.catalog_code and c.mold_type='CALHA'
        join public.piece_types p on p.id=pm.piece_type_id and p.organization_id=pm.organization_id
        join public.molds m on m.catalog_code=c.code and m.organization_id=pm.organization_id and m.status='ativo'
        where pm.organization_id=new.organization_id and pm.piece_type_id=v_piece_type_id and pm.role='calha'
          and c.channel_geometry=p.custom_fields->'channelGeometry'
      ) then raise exception 'Calha aguardando forma própria ativa com perfil e medidas idênticos.'; end if;
    -- A trava de catálogo tomada acima serializa o uso da mesma forma entre posições.
    if exists (
      select 1 from public.allocations a
      join public.piece_type_molds pm on pm.organization_id=new.organization_id and pm.piece_type_id=v_piece_type_id and pm.role='calha'
      where a.organization_id=new.organization_id and a.status in ('planned','in_progress')
        and a.id<>coalesce(new.id,'00000000-0000-0000-0000-000000000000'::uuid)
        and pm.catalog_code=any(a.mold_catalog_codes)
        and new.occupied_from_at<a.occupied_until_at and new.occupied_until_at>a.occupied_from_at
    ) then raise exception 'A forma própria de calha já está em uso nesse período.'; end if;
$body$;
  definition:=replace(definition,anchor,branch||anchor);
  execute definition;
end; $migration$;

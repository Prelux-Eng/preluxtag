-- Configuração inicial do ambiente local.
-- Reproduz os valores semeados pelas migrations originais (001, 006, 007, 009
-- e 027) para a organização PRELUX. Não contém pedidos, obras nem clientes.

insert into public.organizations (id, name, slug, timezone)
values ('11111111-1111-4111-8111-111111111111', 'PRELUX Estruturas Pré-Moldadas', 'prelux', 'America/Sao_Paulo');

insert into public.calendar_settings (organization_id, default_capacity_minutes, planning_horizon_days)
values ('11111111-1111-4111-8111-111111111111', 480, 365);

-- Segunda a sexta com 480 minutos; sábado e domingo sem expediente.
insert into public.calendar_working_rules (organization_id, weekday, is_working, capacity_minutes)
select '11111111-1111-4111-8111-111111111111', day_number, day_number between 1 and 5, 480
from generate_series(0, 6) as days(day_number);

insert into public.mold_positions (organization_id, code)
select '11111111-1111-4111-8111-111111111111', code
from (values ('P01'), ('P02'), ('P03'), ('P04')) as positions(code);

insert into public.mold_catalog (code, mold_type, measure_label, sort_order) values
  ('LEITO_20', 'LEITO', '20', 1), ('LEITO_25', 'LEITO', '25', 2),
  ('LEITO_30', 'LEITO', '30', 3), ('LEITO_35', 'LEITO', '35', 4),
  ('LEITO_40', 'LEITO', '40', 5), ('LEITO_50', 'LEITO', '50', 6),
  ('LEITO_60', 'LEITO', '60', 7),
  ('LATERAL_25', 'LATERAL', '25', 8), ('LATERAL_30', 'LATERAL', '30', 9),
  ('LATERAL_40', 'LATERAL', '40', 10), ('LATERAL_50', 'LATERAL', '50', 11),
  ('LATERAL_60', 'LATERAL', '60', 12),
  ('BRACO_25X35', 'BRACO', '25x35', 13), ('BRACO_25X52', 'BRACO', '25x52', 14),
  ('BRACO_30X60', 'BRACO', '30x60', 15);

insert into public.calculation_constants (organization_id, constant_key, numeric_value, unit) values
  ('11111111-1111-4111-8111-111111111111', 'concrete_density_t_m3', 2.5, 't/m³'),
  ('11111111-1111-4111-8111-111111111111', 'casting_start_hour', 8, 'h'),
  ('11111111-1111-4111-8111-111111111111', 'casting_duration_minutes', 120, 'min'),
  ('11111111-1111-4111-8111-111111111111', 'curing_duration_hours', 12, 'h');

-- Parâmetros aprovados da Engenharia (versão 1 da migration 027).
insert into public.engineering_parameter_versions (
  organization_id, version_number, preparation_workdays, casting_workdays,
  curing_calendar_days, finishing_workdays, max_castings_per_workday,
  maximum_order_calendar_days, casting_start_time, concrete_density_kg_m3
) values ('11111111-1111-4111-8111-111111111111', 1, 5, 1, 2, 1, 4, 90, time '08:00', 2500.000);

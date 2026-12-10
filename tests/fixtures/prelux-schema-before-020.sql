create type public.calendar_exception_kind as enum ('feriado','dia_extra','parada','manutencao','folga_coletiva','personalizada');
create type public.order_status as enum ('orcamento','aprovado','em_producao','concluido','entregue','atrasado','cancelado');
create type public.production_schedule_status as enum ('planned','in_progress','done','cancelled');
create type public.stock_movement_type as enum ('entrada','saida','producao','ajuste');
create type public.stock_reservation_status as enum ('reserved','consumed','released');
create sequence public.prelux_work_number_seq;
create sequence public.prelux_piece_number_seq;
create table public.allocations (id uuid not null default gen_random_uuid(),organization_id uuid not null,production_order_id uuid not null,mold_position_id uuid not null,scheduled_date date not null,assigned_at timestamp with time zone,released_at timestamp with time zone,assigned_by text,released_by text,release_reason text,status text not null default 'planned'::text,notes text,occupied_from_at timestamp with time zone,occupied_until_at timestamp with time zone,mold_catalog_codes text[] not null default '{}'::text[]);
create table public.audit_logs (id uuid not null default gen_random_uuid(),organization_id uuid not null,entity_name text not null,entity_id uuid,action text not null,actor_label text not null default 'acesso-publico'::text,payload jsonb not null default '{}'::jsonb,created_at timestamp with time zone not null default now());
create table public.calculation_constants (id uuid not null default gen_random_uuid(),organization_id uuid not null,constant_key text not null,numeric_value numeric(18,6) not null,unit text not null,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.calendar_days (organization_id uuid not null,date date not null,is_working boolean not null default false,capacity_minutes integer not null default 0,source text not null default 'regra'::text,exception_id uuid,note text,generated_at timestamp with time zone not null default now());
create table public.calendar_exceptions (id uuid not null default gen_random_uuid(),organization_id uuid not null,name text not null,kind calendar_exception_kind not null default 'personalizada'::calendar_exception_kind,start_date date not null,end_date date not null,is_working boolean not null default false,capacity_minutes integer,priority smallint not null default 0,notes text,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.calendar_settings (organization_id uuid not null,default_capacity_minutes integer not null default 480,planning_horizon_days integer not null default 365,updated_at timestamp with time zone not null default now());
create table public.calendar_working_rules (id uuid not null default gen_random_uuid(),organization_id uuid not null,weekday smallint not null,is_working boolean not null default true,capacity_minutes integer not null default 480);
create table public.clients (id uuid not null default gen_random_uuid(),organization_id uuid not null,name text not null,document text,contact_name text,phone text,email text,address text,observations text,custom_fields jsonb not null default '{}'::jsonb,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.custom_field_definitions (id uuid not null default gen_random_uuid(),organization_id uuid not null,entity_name text not null,field_key text not null,label text not null,field_type text not null,options jsonb not null default '[]'::jsonb,is_required boolean not null default false,is_active boolean not null default true,created_at timestamp with time zone not null default now());
create table public.delay_adjustments (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,reason text not null,occurred_on date not null,impact_days integer not null,previous_forecast_end date not null,adjusted_forecast_end date not null,recorded_by text,created_at timestamp with time zone not null default now());
create table public.engineering_parameter_versions (id uuid not null default gen_random_uuid(),organization_id uuid not null,version_number integer not null,preparation_workdays smallint not null,casting_workdays smallint not null,curing_calendar_days smallint not null,finishing_workdays smallint not null,max_castings_per_workday smallint not null,maximum_order_calendar_days smallint not null,casting_start_time time without time zone not null,concrete_density_kg_m3 numeric(12,3) not null,created_at timestamp with time zone not null default now());
create table public.engineering_projects (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.factory_plan_confirmation_receipts (organization_id uuid not null,idempotency_key uuid not null,request_fingerprint text not null,response jsonb not null,created_at timestamp with time zone not null default now());
create table public.factory_plan_revisions (organization_id uuid not null,revision bigint not null default 1,last_transaction_id xid8,updated_at timestamp with time zone not null default now());
create table public.mold_catalog (code text not null,mold_type text not null,measure_label text not null,sort_order smallint not null,channel_geometry jsonb);
create table public.mold_piece_types (organization_id uuid not null,mold_id uuid not null,piece_type_id uuid not null,created_at timestamp with time zone not null default now());
create table public.mold_position_configuration_history (id uuid not null default gen_random_uuid(),organization_id uuid not null,mold_position_id uuid not null,position_code text not null,configuration_kind text,braco_catalog_code text,leito_catalog_code text,lateral_catalog_code text,status text not null,notes text,recorded_at timestamp with time zone not null default now(),braco_measure_snapshot text,leito_measure_snapshot text,lateral_measure_snapshot text);
create table public.mold_positions (id uuid not null default gen_random_uuid(),organization_id uuid not null,code text not null,status text not null default 'disponivel'::text,notes text,created_at timestamp with time zone not null default now(),configuration_kind text,braco_catalog_code text,leito_catalog_code text,lateral_catalog_code text,form_reset_at timestamp with time zone,version integer not null default 1);
create table public.mold_preparations (id uuid not null default gen_random_uuid(),organization_id uuid not null,mold_id uuid not null,start_date date not null,end_date date not null,status text not null default 'planejada'::text,checklist jsonb not null default '{"limpeza": false, "montagem": false, "desmoldante": false}'::jsonb,approved_by text,approved_at timestamp with time zone,observations text,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.molds (id uuid not null default gen_random_uuid(),organization_id uuid not null,code text not null,name text not null,mold_type text not null default 'personalizado'::text,dimensions text not null default ''::text,cycle_minutes_per_unit integer,preparation_days smallint not null default 5,status text not null default 'ativo'::text,observations text,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now(),catalog_code text);
create table public.order_items (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,piece_type_id uuid not null,quantity integer not null,production_minutes_snapshot integer not null,sequence smallint not null default 1,observations text,created_at timestamp with time zone not null default now());
create table public.orders (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_number text,client_id uuid not null,start_date date not null default CURRENT_DATE,requested_due_date date,planned_end_date date,status order_status not null default 'orcamento'::order_status,observations text,custom_fields jsonb not null default '{}'::jsonb,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now(),work_id uuid,planned_start_date date,forecast_end_date date,approved_at timestamp with time zone,engineering_parameter_version_id uuid,version integer not null default 1);
create table public.organizations (id uuid not null default gen_random_uuid(),name text not null,slug text not null,timezone text not null default 'America/Sao_Paulo'::text,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.piece_categories (id uuid not null default gen_random_uuid(),organization_id uuid not null,name text not null,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.piece_type_molds (organization_id uuid not null,piece_type_id uuid not null,role text not null,catalog_code text not null,created_at timestamp with time zone not null default now());
create table public.piece_types (id uuid not null default gen_random_uuid(),organization_id uuid not null,category_id uuid,code text not null,name text not null,dimensions text not null default ''::text,weight_kg numeric(36,3),production_minutes_per_unit integer not null,initial_stock_quantity integer not null default 0,stock_minimum_quantity integer not null default 0,observations text,custom_fields jsonb not null default '{}'::jsonb,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now(),volume_m3 numeric(36,6),reinforcement_spec text,curing_days integer,piece_kind text,dimension_x_cm numeric(12,3),dimension_y_cm numeric(12,3),dimension_z_cm numeric(12,3),volume_cm3 numeric(36,3),version integer not null default 1);
create table public.production_label_print_events (id uuid not null default gen_random_uuid(),organization_id uuid not null,production_order_id uuid not null,version_number integer not null,idempotency_key uuid not null,request_fingerprint text not null,printed_by text not null,requested_at timestamp with time zone not null default now());
create table public.production_label_versions (organization_id uuid not null,production_order_id uuid not null,order_id uuid not null,version_number integer not null,label_code text not null,order_number text not null,piece_code text not null,piece_name text not null,client_name text not null,observations text not null default ''::text,generated_at timestamp with time zone not null);
create table public.production_labels (production_order_id uuid not null,organization_id uuid not null,order_id uuid not null,label_code text not null,order_number text not null,piece_code text not null,piece_name text not null,client_name text not null,observations text not null default ''::text,generated_at timestamp with time zone not null default now(),version_number integer not null default 1);
create table public.production_order_steps (id uuid not null default gen_random_uuid(),organization_id uuid not null,production_order_id uuid not null,step_kind text not null,sequence smallint not null,duration_minutes integer,planned_start_at timestamp with time zone,planned_end_at timestamp with time zone,actual_start_at timestamp with time zone,actual_end_at timestamp with time zone,status text not null default 'planned'::text,notes text,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.production_orders (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,order_item_id uuid not null,unit_sequence integer not null,planned_cast_date date not null,planned_cure_start_date date not null,planned_cure_end_date date not null,planned_finish_date date not null,planned_end_date date not null,forecast_end_date date not null,curing_days smallint not null default 2,production_minutes_snapshot integer not null default 0,status text not null default 'planned'::text,notes text,created_at timestamp with time zone not null default now(),version integer not null default 1);
create table public.production_schedules (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,order_item_id uuid not null,piece_type_id uuid not null,work_date date not null,planned_quantity integer not null,planned_minutes integer not null,actual_quantity integer not null default 0,status production_schedule_status not null default 'planned'::production_schedule_status,notes text,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.project_section_items (id uuid not null default gen_random_uuid(),organization_id uuid not null,section_id uuid not null,order_item_id uuid not null,quantity integer not null,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.project_sections (id uuid not null default gen_random_uuid(),organization_id uuid not null,project_id uuid not null,section_name text not null,sort_order smallint not null default 1,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.resource_allocations (id uuid not null default gen_random_uuid(),organization_id uuid not null,resource_kind text not null,mold_id uuid,resource_name text not null,order_item_id uuid not null,start_date date not null,end_date date not null,status text not null default 'planned'::text,conflict_reason text,conflict_responsible text,observations text,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.stock_movements (id uuid not null default gen_random_uuid(),organization_id uuid not null,piece_type_id uuid not null,movement_type stock_movement_type not null,quantity integer not null,order_id uuid,occurred_at timestamp with time zone not null default now(),notes text,created_at timestamp with time zone not null default now());
create table public.stock_reservations (id uuid not null default gen_random_uuid(),organization_id uuid not null,order_id uuid not null,order_item_id uuid not null,piece_type_id uuid not null,quantity integer not null,status stock_reservation_status not null default 'reserved'::stock_reservation_status,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
create table public.withdrawn_unit_form_events (source_allocation_id uuid not null,organization_id uuid not null,source_unit_id uuid not null,mold_position_id uuid not null,mold_catalog_codes text[] not null,occupied_until_at timestamp with time zone not null,recorded_at timestamp with time zone not null default now(),scheduled_date date not null,occupied_from_at timestamp with time zone,casting_completed boolean not null,production_minutes_snapshot integer);
create table public.works (id uuid not null default gen_random_uuid(),organization_id uuid not null,work_number text,name text not null,client_id uuid not null,address text,responsible_name text,start_date date,requested_due_date date,status text not null default 'planejamento'::text,observations text,is_active boolean not null default true,created_at timestamp with time zone not null default now(),updated_at timestamp with time zone not null default now());
alter table public.production_order_steps add constraint production_order_steps_check CHECK (((planned_start_at IS NULL) = (planned_end_at IS NULL)));
alter table public.production_order_steps add constraint production_order_steps_check1 CHECK (((planned_end_at IS NULL) OR (planned_end_at > planned_start_at)));
alter table public.production_order_steps add constraint production_order_steps_check2 CHECK (((actual_start_at IS NULL) = (actual_end_at IS NULL)));
alter table public.production_order_steps add constraint production_order_steps_check3 CHECK (((actual_end_at IS NULL) OR (actual_end_at >= actual_start_at)));
alter table public.production_order_steps add constraint production_order_steps_duration_minutes_check CHECK (((duration_minutes IS NULL) OR (duration_minutes >= 0)));
alter table public.production_order_steps add constraint production_order_steps_organization_id_production_order_id__key UNIQUE (organization_id, production_order_id, step_kind);
alter table public.production_order_steps add constraint production_order_steps_organization_id_production_order_id_key1 UNIQUE (organization_id, production_order_id, sequence);
alter table public.production_order_steps add constraint production_order_steps_pkey PRIMARY KEY (id);
alter table public.production_order_steps add constraint production_order_steps_sequence_check CHECK ((sequence > 0));
alter table public.production_order_steps add constraint production_order_steps_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'done'::text, 'cancelled'::text])));
alter table public.production_order_steps add constraint production_order_steps_step_kind_check CHECK ((step_kind = ANY (ARRAY['preparacao'::text, 'concretagem'::text, 'cura'::text, 'acabamento'::text, 'inspecao'::text, 'liberacao'::text])));
alter table public.calculation_constants add constraint calculation_constants_casting_start_hour_check CHECK (((constant_key <> 'casting_start_hour'::text) OR ((numeric_value = trunc(numeric_value)) AND ((numeric_value >= (0)::numeric) AND (numeric_value <= (23)::numeric)))));
alter table public.calculation_constants add constraint calculation_constants_constant_key_check CHECK ((length(TRIM(BOTH FROM constant_key)) > 0));
alter table public.calculation_constants add constraint calculation_constants_numeric_value_check CHECK ((numeric_value >= (0)::numeric));
alter table public.calculation_constants add constraint calculation_constants_organization_id_constant_key_key UNIQUE (organization_id, constant_key);
alter table public.calculation_constants add constraint calculation_constants_pkey PRIMARY KEY (id);
alter table public.calculation_constants add constraint calculation_constants_unit_check CHECK ((length(TRIM(BOTH FROM unit)) > 0));
alter table public.engineering_projects add constraint engineering_projects_organization_id_id_key UNIQUE (organization_id, id);
alter table public.engineering_projects add constraint engineering_projects_organization_id_order_id_key UNIQUE (organization_id, order_id);
alter table public.engineering_projects add constraint engineering_projects_pkey PRIMARY KEY (id);
alter table public.project_sections add constraint project_sections_organization_id_id_key UNIQUE (organization_id, id);
alter table public.project_sections add constraint project_sections_organization_id_project_id_section_name_key UNIQUE (organization_id, project_id, section_name);
alter table public.project_sections add constraint project_sections_pkey PRIMARY KEY (id);
alter table public.project_sections add constraint project_sections_section_name_check CHECK ((length(TRIM(BOTH FROM section_name)) > 0));
alter table public.project_sections add constraint project_sections_sort_order_check CHECK ((sort_order > 0));
alter table public.project_section_items add constraint project_section_items_organization_id_section_id_order_item_key UNIQUE (organization_id, section_id, order_item_id);
alter table public.project_section_items add constraint project_section_items_pkey PRIMARY KEY (id);
alter table public.project_section_items add constraint project_section_items_quantity_check CHECK ((quantity > 0));
alter table public.engineering_parameter_versions add constraint engineering_parameter_version_maximum_order_calendar_days_check CHECK ((maximum_order_calendar_days > 0));
alter table public.engineering_parameter_versions add constraint engineering_parameter_version_organization_id_version_numbe_key UNIQUE (organization_id, version_number);
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_casting_workdays_check CHECK ((casting_workdays = 1));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_concrete_density_kg_m3_check CHECK ((concrete_density_kg_m3 > (0)::numeric));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_curing_calendar_days_check CHECK ((curing_calendar_days > 0));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_finishing_workdays_check CHECK ((finishing_workdays = 1));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_max_castings_per_workday_check CHECK ((max_castings_per_workday > 0));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_organization_id_id_key UNIQUE (organization_id, id);
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_pkey PRIMARY KEY (id);
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_preparation_workdays_check CHECK ((preparation_workdays > 0));
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_version_number_check CHECK ((version_number > 0));
alter table public.factory_plan_confirmation_receipts add constraint factory_plan_confirmation_receipts_pkey PRIMARY KEY (organization_id, idempotency_key);
alter table public.factory_plan_confirmation_receipts add constraint factory_plan_confirmation_receipts_request_fingerprint_check CHECK (((char_length(request_fingerprint) >= 1) AND (char_length(request_fingerprint) <= 2048)));
alter table public.factory_plan_confirmation_receipts add constraint factory_plan_confirmation_receipts_response_check CHECK ((jsonb_typeof(response) = 'object'::text));
alter table public.molds add constraint molds_cycle_minutes_per_unit_check CHECK ((cycle_minutes_per_unit > 0));
alter table public.molds add constraint molds_organization_id_code_key UNIQUE (organization_id, code);
alter table public.molds add constraint molds_pkey PRIMARY KEY (id);
alter table public.molds add constraint molds_preparation_days_check CHECK ((preparation_days = 5));
alter table public.molds add constraint molds_status_check CHECK ((status = ANY (ARRAY['ativo'::text, 'manutencao'::text, 'bloqueado'::text, 'retirado'::text])));
alter table public.mold_preparations add constraint mold_preparations_pkey PRIMARY KEY (id);
alter table public.mold_preparations add constraint mold_preparations_status_check CHECK ((status = ANY (ARRAY['planejada'::text, 'em_andamento'::text, 'aguardando_aprovacao'::text, 'aprovada'::text, 'reprovada'::text, 'cancelada'::text])));
alter table public.works add constraint works_check CHECK (((requested_due_date IS NULL) OR (start_date IS NULL) OR (requested_due_date >= start_date)));
alter table public.works add constraint works_pkey PRIMARY KEY (id);
alter table public.works add constraint works_status_check CHECK ((status = ANY (ARRAY['planejamento'::text, 'ativa'::text, 'concluida'::text, 'cancelada'::text])));
alter table public.mold_piece_types add constraint mold_piece_types_pkey PRIMARY KEY (mold_id, piece_type_id);
alter table public.resource_allocations add constraint resource_allocations_check CHECK ((end_date >= start_date));
alter table public.resource_allocations add constraint resource_allocations_check1 CHECK ((((resource_kind = 'mold'::text) AND (mold_id IS NOT NULL)) OR ((resource_kind = 'other'::text) AND (mold_id IS NULL))));
alter table public.resource_allocations add constraint resource_allocations_pkey PRIMARY KEY (id);
alter table public.resource_allocations add constraint resource_allocations_resource_kind_check CHECK ((resource_kind = ANY (ARRAY['mold'::text, 'other'::text])));
alter table public.resource_allocations add constraint resource_allocations_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'done'::text, 'cancelled'::text])));
alter table public.production_label_print_events add constraint production_label_print_events_organization_id_idempotency_k_key UNIQUE (organization_id, idempotency_key, production_order_id);
alter table public.production_label_print_events add constraint production_label_print_events_pkey PRIMARY KEY (id);
alter table public.production_label_print_events add constraint production_label_print_events_printed_by_check CHECK (((length(btrim(printed_by)) >= 1) AND (length(btrim(printed_by)) <= 120)));
alter table public.factory_plan_revisions add constraint factory_plan_revisions_pkey PRIMARY KEY (organization_id);
alter table public.factory_plan_revisions add constraint factory_plan_revisions_revision_check CHECK ((revision > 0));
alter table public.production_label_versions add constraint production_label_versions_label_code_check CHECK (((length(label_code) >= 1) AND (length(label_code) <= 180)));
alter table public.production_label_versions add constraint production_label_versions_observations_check CHECK ((length(observations) <= 500));
alter table public.production_label_versions add constraint production_label_versions_pkey PRIMARY KEY (organization_id, production_order_id, version_number);
alter table public.production_label_versions add constraint production_label_versions_version_number_check CHECK ((version_number > 0));
alter table public.organizations add constraint organizations_pkey PRIMARY KEY (id);
alter table public.organizations add constraint organizations_slug_key UNIQUE (slug);
alter table public.calendar_settings add constraint calendar_settings_default_capacity_minutes_check CHECK ((default_capacity_minutes >= 0));
alter table public.calendar_settings add constraint calendar_settings_pkey PRIMARY KEY (organization_id);
alter table public.calendar_settings add constraint calendar_settings_planning_horizon_days_check CHECK (((planning_horizon_days >= 1) AND (planning_horizon_days <= 730)));
alter table public.calendar_working_rules add constraint calendar_working_rules_capacity_minutes_check CHECK ((capacity_minutes >= 0));
alter table public.calendar_working_rules add constraint calendar_working_rules_organization_id_weekday_key UNIQUE (organization_id, weekday);
alter table public.calendar_working_rules add constraint calendar_working_rules_pkey PRIMARY KEY (id);
alter table public.calendar_working_rules add constraint calendar_working_rules_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)));
alter table public.calendar_exceptions add constraint calendar_exceptions_capacity_minutes_check CHECK (((capacity_minutes IS NULL) OR (capacity_minutes >= 0)));
alter table public.calendar_exceptions add constraint calendar_exceptions_check CHECK ((end_date >= start_date));
alter table public.calendar_exceptions add constraint calendar_exceptions_pkey PRIMARY KEY (id);
alter table public.calendar_days add constraint calendar_days_capacity_minutes_check CHECK ((capacity_minutes >= 0));
alter table public.calendar_days add constraint calendar_days_pkey PRIMARY KEY (organization_id, date);
alter table public.calendar_days add constraint calendar_days_source_check CHECK ((source = ANY (ARRAY['regra'::text, 'excecao'::text, 'manual'::text])));
alter table public.piece_categories add constraint piece_categories_organization_id_name_key UNIQUE (organization_id, name);
alter table public.piece_categories add constraint piece_categories_pkey PRIMARY KEY (id);
alter table public.custom_field_definitions add constraint custom_field_definitions_entity_name_check CHECK ((entity_name = ANY (ARRAY['piece_type'::text, 'client'::text, 'order'::text])));
alter table public.custom_field_definitions add constraint custom_field_definitions_field_type_check CHECK ((field_type = ANY (ARRAY['text'::text, 'number'::text, 'date'::text, 'boolean'::text, 'select'::text])));
alter table public.custom_field_definitions add constraint custom_field_definitions_organization_id_entity_name_field__key UNIQUE (organization_id, entity_name, field_key);
alter table public.custom_field_definitions add constraint custom_field_definitions_pkey PRIMARY KEY (id);
alter table public.clients add constraint clients_pkey PRIMARY KEY (id);
alter table public.order_items add constraint order_items_order_id_sequence_key UNIQUE (order_id, sequence);
alter table public.order_items add constraint order_items_pkey PRIMARY KEY (id);
alter table public.order_items add constraint order_items_production_minutes_snapshot_check CHECK ((production_minutes_snapshot > 0));
alter table public.order_items add constraint order_items_quantity_check CHECK ((quantity > 0));
alter table public.order_items add constraint order_items_sequence_check CHECK ((sequence > 0));
alter table public.production_schedules add constraint production_schedules_actual_quantity_check CHECK ((actual_quantity >= 0));
alter table public.production_schedules add constraint production_schedules_order_item_id_work_date_key UNIQUE (order_item_id, work_date);
alter table public.production_schedules add constraint production_schedules_pkey PRIMARY KEY (id);
alter table public.production_schedules add constraint production_schedules_planned_minutes_check CHECK ((planned_minutes > 0));
alter table public.production_schedules add constraint production_schedules_planned_quantity_check CHECK ((planned_quantity > 0));
alter table public.stock_movements add constraint stock_movements_pkey PRIMARY KEY (id);
alter table public.stock_movements add constraint stock_movements_quantity_check CHECK ((quantity > 0));
alter table public.stock_reservations add constraint stock_reservations_order_item_id_key UNIQUE (order_item_id);
alter table public.stock_reservations add constraint stock_reservations_pkey PRIMARY KEY (id);
alter table public.stock_reservations add constraint stock_reservations_quantity_check CHECK ((quantity > 0));
alter table public.audit_logs add constraint audit_logs_pkey PRIMARY KEY (id);
alter table public.orders add constraint orders_check CHECK (((requested_due_date IS NULL) OR (requested_due_date >= start_date)));
alter table public.orders add constraint orders_pkey PRIMARY KEY (id);
alter table public.orders add constraint orders_version_positive_check CHECK ((version > 0));
alter table public.allocations add constraint allocations_check CHECK (((released_at IS NULL) OR (assigned_at IS NULL) OR (released_at >= assigned_at)));
alter table public.allocations add constraint allocations_occupied_window_check CHECK ((((occupied_from_at IS NULL) AND (occupied_until_at IS NULL)) OR ((occupied_from_at IS NOT NULL) AND (occupied_until_at IS NOT NULL) AND (occupied_until_at > occupied_from_at))));
alter table public.allocations add constraint allocations_pkey PRIMARY KEY (id);
alter table public.allocations add constraint allocations_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'done'::text, 'cancelled'::text])));
alter table public.delay_adjustments add constraint delay_adjustments_check CHECK (((adjusted_forecast_end - previous_forecast_end) = impact_days));
alter table public.delay_adjustments add constraint delay_adjustments_impact_days_check CHECK ((impact_days <> 0));
alter table public.delay_adjustments add constraint delay_adjustments_pkey PRIMARY KEY (id);
alter table public.production_labels add constraint production_labels_current_version_unique UNIQUE (organization_id, production_order_id, version_number);
alter table public.production_labels add constraint production_labels_label_code_check CHECK (((length(label_code) >= 1) AND (length(label_code) <= 180)));
alter table public.production_labels add constraint production_labels_observations_check CHECK ((length(observations) <= 500));
alter table public.production_labels add constraint production_labels_pkey PRIMARY KEY (production_order_id);
alter table public.production_labels add constraint production_labels_version_number_check CHECK ((version_number > 0));
alter table public.piece_types add constraint piece_types_curing_days_check CHECK (((curing_days IS NULL) OR (curing_days >= 0)));
alter table public.piece_types add constraint piece_types_dimensions_complete_check CHECK ((((dimension_x_cm IS NULL) AND (dimension_y_cm IS NULL) AND (dimension_z_cm IS NULL)) OR ((dimension_x_cm IS NOT NULL) AND (dimension_y_cm IS NOT NULL) AND (dimension_z_cm IS NOT NULL))));
alter table public.piece_types add constraint piece_types_dimensions_positive_check CHECK ((((dimension_x_cm IS NULL) OR (dimension_x_cm > (0)::numeric)) AND ((dimension_y_cm IS NULL) OR (dimension_y_cm > (0)::numeric)) AND ((dimension_z_cm IS NULL) OR (dimension_z_cm > (0)::numeric))));
alter table public.piece_types add constraint piece_types_initial_stock_quantity_check CHECK ((initial_stock_quantity >= 0));
alter table public.piece_types add constraint piece_types_organization_id_code_key UNIQUE (organization_id, code);
alter table public.piece_types add constraint piece_types_piece_kind_check CHECK (((piece_kind IS NULL) OR (piece_kind = ANY (ARRAY['braco'::text, 'pilar'::text, 'viga'::text, 'placa'::text, 'calha'::text]))));
alter table public.piece_types add constraint piece_types_pkey PRIMARY KEY (id);
alter table public.piece_types add constraint piece_types_production_minutes_per_unit_check CHECK ((production_minutes_per_unit > 0));
alter table public.piece_types add constraint piece_types_stock_minimum_quantity_check CHECK ((stock_minimum_quantity >= 0));
alter table public.piece_types add constraint piece_types_version_positive_check CHECK ((version > 0));
alter table public.piece_types add constraint piece_types_volume_m3_check CHECK (((volume_m3 IS NULL) OR (volume_m3 >= (0)::numeric)));
alter table public.piece_types add constraint piece_types_weight_kg_check CHECK (((weight_kg IS NULL) OR (weight_kg >= (0)::numeric)));
alter table public.production_orders add constraint production_orders_curing_days_check CHECK ((curing_days > 0));
alter table public.production_orders add constraint production_orders_pkey PRIMARY KEY (id);
alter table public.production_orders add constraint production_orders_production_minutes_snapshot_check CHECK ((production_minutes_snapshot >= 0));
alter table public.production_orders add constraint production_orders_stage_date_order_check CHECK (((planned_cure_start_date >= planned_cast_date) AND (planned_cure_end_date >= planned_cure_start_date) AND (planned_finish_date >= planned_cure_end_date) AND (planned_end_date = planned_finish_date)));
alter table public.production_orders add constraint production_orders_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'in_progress'::text, 'done'::text, 'pronta'::text, 'cancelled'::text, 'scrapped'::text])));
alter table public.production_orders add constraint production_orders_unit_sequence_check CHECK ((unit_sequence > 0));
alter table public.production_orders add constraint production_orders_version_positive_check CHECK ((version > 0));
alter table public.mold_catalog add constraint mold_catalog_measure_label_nonblank_check CHECK ((length(TRIM(BOTH FROM measure_label)) > 0));
alter table public.mold_catalog add constraint mold_catalog_mold_type_check CHECK ((mold_type = ANY (ARRAY['LEITO'::text, 'LATERAL'::text, 'BRACO'::text, 'CALHA'::text])));
alter table public.mold_catalog add constraint mold_catalog_mold_type_measure_label_key UNIQUE (mold_type, measure_label);
alter table public.mold_catalog add constraint mold_catalog_pkey PRIMARY KEY (code);
alter table public.mold_positions add constraint mold_positions_code_check CHECK ((code = ANY (ARRAY['P01'::text, 'P02'::text, 'P03'::text, 'P04'::text])));
alter table public.mold_positions add constraint mold_positions_configuration_kind_check CHECK (((configuration_kind IS NULL) OR (configuration_kind = ANY (ARRAY['braco'::text, 'pilar_viga'::text, 'placa'::text]))));
alter table public.mold_positions add constraint mold_positions_configuration_shape_check CHECK ((((configuration_kind IS NULL) AND (braco_catalog_code IS NULL) AND (leito_catalog_code IS NULL) AND (lateral_catalog_code IS NULL)) OR ((configuration_kind = 'braco'::text) AND (braco_catalog_code IS NOT NULL) AND (leito_catalog_code IS NULL) AND (lateral_catalog_code IS NULL)) OR ((configuration_kind = 'pilar_viga'::text) AND (braco_catalog_code IS NULL) AND (leito_catalog_code IS NOT NULL) AND (lateral_catalog_code IS NOT NULL)) OR ((configuration_kind = 'placa'::text) AND (braco_catalog_code IS NULL) AND (leito_catalog_code IS NULL) AND (lateral_catalog_code IS NULL))));
alter table public.mold_positions add constraint mold_positions_organization_id_code_key UNIQUE (organization_id, code);
alter table public.mold_positions add constraint mold_positions_pkey PRIMARY KEY (id);
alter table public.mold_positions add constraint mold_positions_status_check CHECK ((status = ANY (ARRAY['disponivel'::text, 'em_preparacao'::text, 'em_producao'::text, 'em_manutencao'::text])));
alter table public.mold_positions add constraint mold_positions_version_positive_check CHECK ((version > 0));
alter table public.withdrawn_unit_form_events add constraint withdrawn_unit_form_events_mold_catalog_codes_check CHECK ((cardinality(mold_catalog_codes) > 0));
alter table public.withdrawn_unit_form_events add constraint withdrawn_unit_form_events_pkey PRIMARY KEY (source_allocation_id);
alter table public.withdrawn_unit_form_events add constraint withdrawn_unit_form_events_production_minutes_check CHECK (((production_minutes_snapshot IS NULL) OR (production_minutes_snapshot >= 0)));
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_pkey PRIMARY KEY (id);
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_position_code_check CHECK ((position_code = ANY (ARRAY['P01'::text, 'P02'::text, 'P03'::text, 'P04'::text])));
alter table public.piece_type_molds add constraint piece_type_molds_check CHECK ((((role = 'braco'::text) AND (catalog_code ~~ 'BRACO_%'::text)) OR ((role = 'leito'::text) AND (catalog_code ~~ 'LEITO_%'::text)) OR ((role = 'lateral'::text) AND (catalog_code ~~ 'LATERAL_%'::text)) OR ((role = 'calha'::text) AND (catalog_code ~~ 'CALHA_%'::text))));
alter table public.piece_type_molds add constraint piece_type_molds_pkey PRIMARY KEY (piece_type_id, role);
alter table public.piece_type_molds add constraint piece_type_molds_role_check CHECK ((role = ANY (ARRAY['braco'::text, 'leito'::text, 'lateral'::text, 'calha'::text])));
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.snapshot_allocation_form()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  select coalesce(pg_catalog.array_agg(ptm.catalog_code order by ptm.catalog_code)
    filter (where ptm.catalog_code is not null), '{}'::text[])
  into new.mold_catalog_codes
  from public.production_orders po
  join public.order_items oi
    on oi.organization_id = po.organization_id and oi.id = po.order_item_id
  left join public.piece_type_molds ptm
    on ptm.organization_id = oi.organization_id and ptm.piece_type_id = oi.piece_type_id
  where po.organization_id = new.organization_id and po.id = new.production_order_id;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.reset_form_when_position_kind_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.configuration_kind is distinct from old.configuration_kind then
    new.form_reset_at := pg_catalog.now();
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_resource_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
v_piece_type_id uuid;
v_mold_code text;
v_last_use_end date;
v_has_prep boolean;
begin
if new.end_date < new.start_date then
raise exception 'A data final não pode ser anterior à data inicial.';
end if;
if not exists (
select 1 from public.order_items oi
where oi.id = new.order_item_id and oi.organization_id = new.organization_id
) then
raise exception 'O item de produção não pertence a esta unidade.';
end if;
if new.status in ('planned', 'in_progress') and exists (
select 1 from public.order_items oi
join public.orders o on o.id = oi.order_id and o.organization_id = oi.organization_id
where oi.id = new.order_item_id and oi.organization_id = new.organization_id
and o.status in ('concluido', 'entregue', 'cancelado')
) then
raise exception 'Pedidos concluídos, entregues ou cancelados não aceitam novas alocações.';
end if;
if new.resource_kind = 'mold' and not exists (
select 1 from public.molds m where m.id = new.mold_id and m.organization_id = new.organization_id
) then
raise exception 'Molde não encontrado nesta unidade.';
end if;
if new.resource_kind = 'other' and new.mold_id is not null then
raise exception 'Recurso auxiliar não pode apontar para um molde.';
end if;
if new.status = 'cancelled' then
return new;
end if;
if new.resource_kind = 'mold' then
if new.mold_id is null then raise exception 'Selecione um molde.'; end if;
select code into v_mold_code from public.molds
where id = new.mold_id and organization_id = new.organization_id and status = 'ativo';
if v_mold_code is null then raise exception 'Molde não encontrado ou indisponível.'; end if;
new.resource_name := v_mold_code;
perform pg_advisory_xact_lock(hashtext(new.organization_id::text || ':mold:' || new.mold_id::text)::bigint);
if exists (
select 1 from public.resource_allocations a
where a.organization_id = new.organization_id
and a.resource_kind = 'mold'
and a.mold_id = new.mold_id
and a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
and a.status <> 'cancelled'
and a.start_date <= new.end_date and a.end_date >= new.start_date
) then
raise exception 'O molde já está ocupado neste período.';
end if;
if exists (
select 1 from public.mold_preparations p
where p.organization_id = new.organization_id
and p.mold_id = new.mold_id
and p.status <> 'cancelada'
and p.start_date <= new.end_date and p.end_date >= new.start_date
) then
raise exception 'O molde está em preparação durante este período.';
end if;
select piece_type_id into v_piece_type_id from public.order_items
where id = new.order_item_id and organization_id = new.organization_id;
if not exists (
select 1 from public.mold_piece_types
where organization_id = new.organization_id
and mold_id = new.mold_id and piece_type_id = v_piece_type_id
) then
raise exception 'O molde não está cadastrado para fabricar este tipo de peça.';
end if;
select max(end_date) into v_last_use_end from public.resource_allocations a
where a.organization_id = new.organization_id
and a.resource_kind = 'mold' and a.mold_id = new.mold_id
and a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
and a.status <> 'cancelled' and a.end_date < new.start_date;
select exists (
select 1 from public.mold_preparations p
where p.organization_id = new.organization_id
and p.mold_id = new.mold_id
and p.status = 'aprovada'
and p.end_date < new.start_date
and (v_last_use_end is null or p.end_date >= v_last_use_end)
) into v_has_prep;
if not v_has_prep then
raise exception 'A produção exige preparação aprovada do molde depois do último uso.';
end if;
else
if new.mold_id is not null then raise exception 'Recurso auxiliar não pode apontar para um molde.'; end if;
new.resource_name := nullif(trim(new.resource_name), '');
if new.resource_name is null then raise exception 'Informe o nome do outro recurso.'; end if;
perform pg_advisory_xact_lock(hashtext(new.organization_id::text || ':other:' || lower(new.resource_name))::bigint);
if exists (
select 1 from public.resource_allocations a
where a.organization_id = new.organization_id
and a.resource_kind = 'other'
and lower(a.resource_name) = lower(new.resource_name)
and a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
and a.status <> 'cancelled'
and a.start_date <= new.end_date and a.end_date >= new.start_date
) and (nullif(trim(new.conflict_reason), '') is null or nullif(trim(new.conflict_responsible), '') is null) then
raise exception 'Conflito com outro recurso: registre a justificativa e o responsável para manter a alocação.';
end if;
end if;
return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_mold_preparation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_required_workdays integer;
  v_completion_day date;
begin
  select m.preparation_days::integer into v_required_workdays
  from public.molds m
  where m.id = new.mold_id and m.organization_id = new.organization_id and m.status <> 'retirado';
  if not found then
    raise exception 'Forma não encontrada ou retirada nesta unidade.';
  end if;

  select cd.date into v_completion_day
  from public.calendar_days cd
  where cd.organization_id = new.organization_id
    and cd.is_working = true
    and cd.date >= new.start_date
  order by cd.date
  offset (v_required_workdays - 1) limit 1;

  if v_completion_day is null then
    raise exception 'Gere o calendário de dias úteis antes de programar a preparação da forma.';
  end if;
  if new.end_date <> v_completion_day then
    raise exception 'A preparação da forma deve abranger cinco dias úteis do calendário.';
  end if;

  if new.status = 'aprovada' then
    if new.end_date > current_date then
      raise exception 'A preparação só pode ser aprovada depois dos cinco dias úteis.';
    end if;
    if coalesce((new.checklist->>'limpeza')::boolean, false) is not true
      or coalesce((new.checklist->>'desmoldante')::boolean, false) is not true
      or coalesce((new.checklist->>'montagem')::boolean, false) is not true then
      raise exception 'Conclua limpeza, desmoldante e montagem antes de aprovar a forma.';
    end if;
    if nullif(trim(new.approved_by), '') is null then
      raise exception 'Informe quem aprovou a preparação da forma.';
    end if;
    new.approved_at := coalesce(new.approved_at, now());
  else
    new.approved_at := null;
  end if;

  if new.status <> 'cancelada' then
    perform pg_advisory_xact_lock(hashtext(new.organization_id::text || ':mold:' || new.mold_id::text)::bigint);
    if exists (
      select 1 from public.mold_preparations p
      where p.organization_id = new.organization_id
        and p.mold_id = new.mold_id
        and p.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
        and p.status <> 'cancelada'
        and p.start_date <= new.end_date and p.end_date >= new.start_date
    ) then
      raise exception 'A forma já tem outra preparação neste período.';
    end if;
    if exists (
      select 1 from public.resource_allocations a
      where a.organization_id = new.organization_id
        and a.resource_kind = 'mold'
        and a.mold_id = new.mold_id
        and a.status <> 'cancelled'
        and a.start_date <= new.end_date and a.end_date >= new.start_date
    ) then
      raise exception 'A forma está alocada à produção durante este período.';
    end if;
  end if;
  return new;
end;
$function$
;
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
      where oi.id = item_id and oi.organization_id = p_org_id and oi.order_id = p_order_id and oi.piece_type_id = v_piece_type_id
    ) then raise exception 'Item da programação não pertence ao pedido informado.'; end if;
    if not exists (
      select 1 from public.calendar_days cd
      where cd.organization_id = p_org_id and cd.date = (unit_row->>'castDate')::date and cd.is_working = true
    ) then raise exception 'A concretagem precisa ocorrer em um dia útil do calendário.'; end if;
    select mp.id into position_id from public.mold_positions mp
    where mp.organization_id = p_org_id and mp.code = unit_row->>'positionCode' and mp.status <> 'em_manutencao';
    if position_id is null then raise exception 'Posição inexistente ou em manutenção.'; end if;

    insert into public.production_orders (
      organization_id, order_id, order_item_id, unit_sequence,
      planned_cast_date, planned_cure_start_date, planned_cure_end_date,
      planned_finish_date, planned_end_date, forecast_end_date,
      curing_days, production_minutes_snapshot, status
    ) values (
      p_org_id, p_order_id, item_id, unit_sequence,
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

    insert into public.allocations (
      organization_id, production_order_id, mold_position_id, scheduled_date,
      occupied_from_at, occupied_until_at, status
    ) values (
      p_org_id, production_order_id, position_id, (unit_row->>'castDate')::date,
      nullif(unit_row->>'occupiedFromAt', '')::timestamptz,
      nullif(unit_row->>'occupiedUntilAt', '')::timestamptz, 'planned'
    );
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

  if v_piece_kind = 'braco' then
    v_catalog_code := nullif(trim(v_catalogs->>'braco'), '');
    select count(*)::integer into v_catalog_count from public.mold_catalog c
    where c.code = v_catalog_code and c.mold_type = 'BRACO'
      and c.measure_label ~ '^\s*[0-9]+([.][0-9]+)?\s*[xX]\s*[0-9]+([.][0-9]+)?\s*$'
      and (regexp_match(lower(c.measure_label), '^\s*([0-9]+([.][0-9]+)?)\s*x\s*([0-9]+([.][0-9]+)?)\s*$'))[1]::numeric = v_x
      and (regexp_match(lower(c.measure_label), '^\s*([0-9]+([.][0-9]+)?)\s*x\s*([0-9]+([.][0-9]+)?)\s*$'))[3]::numeric = v_z;
    if v_catalog_count <> 1 then raise exception 'As medidas X e Z não correspondem a uma forma fixa de braço do catálogo.'; end if;
  elsif v_piece_kind = 'placa' then
    if nullif(trim(v_catalogs->>'braco'), '') is not null
      or nullif(trim(v_catalogs->>'leito'), '') is not null
      or nullif(trim(v_catalogs->>'lateral'), '') is not null then
      raise exception 'Placa não pode exigir forma do catálogo.';
    end if;
  else
    select count(*)::integer into v_catalog_count from public.mold_catalog c
    where (c.code = nullif(trim(v_catalogs->>'leito'), '') and c.mold_type = 'LEITO'
        and c.measure_label ~ '^\s*[0-9]+([.][0-9]+)?\s*$' and trim(c.measure_label)::numeric = v_x)
       or (c.code = nullif(trim(v_catalogs->>'lateral'), '') and c.mold_type = 'LATERAL'
        and c.measure_label ~ '^\s*[0-9]+([.][0-9]+)?\s*$' and trim(c.measure_label)::numeric = v_z);
    if v_catalog_count <> 2 then raise exception 'As medidas X e Z não correspondem à combinação LEITO × LATERAL do catálogo.'; end if;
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

  if v_piece_kind = 'braco' then
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values (p_org_id, v_piece_id, 'braco', v_catalogs->>'braco');
  elsif v_piece_kind in ('pilar', 'viga') then
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values
      (p_org_id, v_piece_id, 'leito', v_catalogs->>'leito'),
      (p_org_id, v_piece_id, 'lateral', v_catalogs->>'lateral');
  end if;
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
CREATE OR REPLACE FUNCTION public.guard_completed_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status = 'concluido' and (tg_op = 'INSERT' or old.status is distinct from new.status)
    and not public.order_all_units_ready(new.organization_id, new.id) then
    raise exception 'O pedido só pode ser concluído quando todas as unidades estiverem prontas.' using errcode = '23514';
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_started_production_order_item_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from public.production_orders po
    where po.organization_id = old.organization_id and po.order_item_id = old.id
      and po.status in ('in_progress', 'done', 'pronta', 'scrapped')
  ) or exists (
    select 1 from public.allocations a
    join public.production_orders po
      on po.organization_id = a.organization_id and po.id = a.production_order_id
    where po.organization_id = old.organization_id and po.order_item_id = old.id
      and a.status in ('in_progress', 'done')
  ) then
    raise exception 'Item com produção iniciada ou concluída não pode ser removido.';
  end if;
  return old;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_piece_type(p_org_id uuid, p_record jsonb, p_mold_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
v_id uuid := nullif(p_record->>'id', '')::uuid;
v_code text := upper(nullif(trim(p_record->>'code'), ''));
v_name text := nullif(trim(p_record->>'name'), '');
v_row public.piece_types;
v_expected integer := coalesce(cardinality(p_mold_ids), 0);
v_valid integer;
begin
if v_code is null or v_name is null then raise exception 'Informe código e nome da peça.'; end if;
if coalesce(nullif(p_record->>'productionMinutesPerUnit', '')::integer, 0) <= 0 then
raise exception 'O tempo de produção por unidade precisa ser maior que zero.';
end if;
select count(distinct selected.mold_id)::integer into v_valid
from unnest(coalesce(p_mold_ids, '{}'::uuid[])) as selected(mold_id)
join public.molds m on m.id = selected.mold_id and m.organization_id = p_org_id;
if v_valid <> v_expected then raise exception 'Uma ou mais compatibilidades de molde são inválidas.'; end if;
if v_id is not null then
if exists (
select 1 from public.resource_allocations a
join public.order_items oi on oi.id = a.order_item_id
where a.organization_id = p_org_id and a.resource_kind = 'mold'
and a.status in ('planned', 'in_progress') and oi.piece_type_id = v_id
and not (a.mold_id = any(coalesce(p_mold_ids, '{}'::uuid[])))
) then
raise exception 'A compatibilidade não pode remover um molde usado por uma produção planejada.';
end if;
update public.piece_types set
code = v_code, name = v_name, dimensions = coalesce(p_record->>'dimensions', ''),
weight_kg = nullif(p_record->>'weightKg', '')::numeric,
volume_m3 = nullif(p_record->>'volumeM3', '')::numeric,
reinforcement_spec = nullif(trim(p_record->>'reinforcementSpec'), ''),
production_minutes_per_unit = (p_record->>'productionMinutesPerUnit')::integer,
curing_days = nullif(p_record->>'curingDays', '')::integer,
initial_stock_quantity = coalesce(nullif(p_record->>'initialStockQuantity', '')::integer, 0),
stock_minimum_quantity = coalesce(nullif(p_record->>'stockMinimumQuantity', '')::integer, 0),
observations = nullif(trim(p_record->>'observations'), '')
where id = v_id and organization_id = p_org_id
returning * into v_row;
if not found then raise exception 'Tipo de peça não encontrado.'; end if;
else
insert into public.piece_types (
organization_id, code, name, dimensions, weight_kg, volume_m3, reinforcement_spec,
production_minutes_per_unit, curing_days, initial_stock_quantity, stock_minimum_quantity, observations
) values (
p_org_id, v_code, v_name, coalesce(p_record->>'dimensions', ''),
nullif(p_record->>'weightKg', '')::numeric, nullif(p_record->>'volumeM3', '')::numeric,
nullif(trim(p_record->>'reinforcementSpec'), ''), (p_record->>'productionMinutesPerUnit')::integer,
nullif(p_record->>'curingDays', '')::integer,
coalesce(nullif(p_record->>'initialStockQuantity', '')::integer, 0),
coalesce(nullif(p_record->>'stockMinimumQuantity', '')::integer, 0),
nullif(trim(p_record->>'observations'), '')
) returning * into v_row;
v_id := v_row.id;
end if;
delete from public.mold_piece_types where organization_id = p_org_id and piece_type_id = v_id;
insert into public.mold_piece_types (organization_id, mold_id, piece_type_id)
select p_org_id, selected.mold_id, v_id
from unnest(coalesce(p_mold_ids, '{}'::uuid[])) as selected(mold_id);
return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_work_record(p_org_id uuid, p_record jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid := nullif(p_record->>'id', '')::uuid;
  v_client_id uuid := nullif(p_record->>'clientId', '')::uuid;
  v_row public.works;
  v_name text := nullif(trim(p_record->>'name'), '');
begin
  if v_name is null or v_client_id is null then
    raise exception 'Informe o nome da obra e o cliente.';
  end if;

  if not exists (
    select 1 from public.clients
    where id = v_client_id and organization_id = p_org_id and is_active
  ) then
    raise exception 'Cliente não encontrado nesta unidade.';
  end if;

  if nullif(p_record->>'requestedDueDate', '') is not null
    and nullif(p_record->>'startDate', '') is not null
    and (p_record->>'requestedDueDate')::date < (p_record->>'startDate')::date then
    raise exception 'O prazo da obra não pode ser anterior ao início.';
  end if;

  if v_id is not null then
    update public.works set
      work_number = nullif(trim(p_record->>'workNumber'), ''),
      name = v_name,
      client_id = v_client_id,
      address = nullif(trim(p_record->>'address'), ''),
      responsible_name = nullif(trim(p_record->>'responsibleName'), ''),
      start_date = nullif(p_record->>'startDate', '')::date,
      requested_due_date = nullif(p_record->>'requestedDueDate', '')::date,
      status = coalesce(nullif(p_record->>'status', ''), 'planejamento'),
      observations = nullif(trim(p_record->>'observations'), '')
    where id = v_id and organization_id = p_org_id
    returning * into v_row;

    if not found then
      raise exception 'Obra não encontrada.';
    end if;
  else
    insert into public.works (
      organization_id, work_number, name, client_id, address, responsible_name,
      start_date, requested_due_date, status, observations
    ) values (
      p_org_id, nullif(trim(p_record->>'workNumber'), ''), v_name, v_client_id,
      nullif(trim(p_record->>'address'), ''), nullif(trim(p_record->>'responsibleName'), ''),
      nullif(p_record->>'startDate', '')::date, nullif(p_record->>'requestedDueDate', '')::date,
      coalesce(nullif(p_record->>'status', ''), 'planejamento'), nullif(trim(p_record->>'observations'), '')
    ) returning * into v_row;
  end if;

  return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.commit_planning_queue(p_org_id uuid, p_plans jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  plan_row jsonb;
  order_row_id uuid;
  plan_result jsonb;
  results jsonb := '[]'::jsonb;
  plan_count integer;
  seen_order_ids uuid[] := '{}'::uuid[];
begin
  if p_plans is null or jsonb_typeof(p_plans) <> 'array' then
    raise exception 'Fila inválida: plans precisa ser uma lista.';
  end if;
  plan_count := jsonb_array_length(p_plans);
  if plan_count > 1000 then
    raise exception 'A fila não pode conter mais de 1000 pedidos.';
  end if;

  for plan_row in select value from jsonb_array_elements(p_plans)
  loop
    order_row_id := nullif(plan_row->>'orderId', '')::uuid;
    if order_row_id is null or jsonb_typeof(plan_row->'plan') is distinct from 'object' then
      raise exception 'A fila contém um pedido ou plano inválido.';
    end if;
    if order_row_id = any(seen_order_ids) then
      raise exception 'A fila contém o mesmo pedido mais de uma vez.';
    end if;
    seen_order_ids := array_append(seen_order_ids, order_row_id);
    if not exists (
      select 1 from public.orders o
      where o.id = order_row_id and o.organization_id = p_org_id and o.is_active = true
    ) then
      raise exception 'Pedido da fila não encontrado.';
    end if;
    if exists (
      select 1 from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = order_row_id
        and po.status in ('in_progress','done','scrapped')
    ) or exists (
      select 1 from public.production_schedules ps
      where ps.organization_id = p_org_id and ps.order_id = order_row_id
        and ps.status in ('in_progress','done')
    ) or exists (
      select 1 from public.allocations a
      join public.production_orders po on po.id = a.production_order_id
      where po.organization_id = p_org_id and po.order_id = order_row_id
        and a.status in ('in_progress','done')
    ) then
      raise exception 'Pedido com produção iniciada ou concluída não pode ser replanejado.';
    end if;
  end loop;

  delete from public.allocations a
  using public.production_orders po
  where a.production_order_id = po.id
    and po.organization_id = p_org_id
    and po.status = 'planned'
    and po.order_id in (select (value->>'orderId')::uuid from jsonb_array_elements(p_plans));
  delete from public.production_orders
  where organization_id = p_org_id and status = 'planned'
    and order_id in (select (value->>'orderId')::uuid from jsonb_array_elements(p_plans));
  delete from public.production_schedules
  where organization_id = p_org_id and status = 'planned'
    and order_id in (select (value->>'orderId')::uuid from jsonb_array_elements(p_plans));

  for plan_row in select value from jsonb_array_elements(p_plans)
  loop
    order_row_id := (plan_row->>'orderId')::uuid;
    select public.commit_order_plan(p_org_id, order_row_id, plan_row->'plan') into plan_result;
    results := results || jsonb_build_array(plan_result);
  end loop;

  return jsonb_build_object('orderCount', plan_count, 'orders', results);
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

  if v_kind = 'braco' then
    if v_arm is null or v_bed is not null or v_side is not null then
      raise exception 'Braço exige um molde BRAÇO e não aceita LEITO/LATERAL.';
    end if;
    if not exists (select 1 from public.mold_catalog where code = v_arm and mold_type = 'BRACO') then
      raise exception 'Selecione uma medida válida do catálogo BRAÇO.';
    end if;
  else
    if v_arm is not null or v_bed is null or v_side is null then
      raise exception 'Pilar e Viga exigem um molde LEITO e um molde LATERAL.';
    end if;
    if not exists (select 1 from public.mold_catalog where code = v_bed and mold_type = 'LEITO')
      or not exists (select 1 from public.mold_catalog where code = v_side and mold_type = 'LATERAL') then
      raise exception 'Selecione medidas válidas de LEITO e LATERAL.';
    end if;
  end if;

  if v_id is not null and exists (
    select 1 from public.resource_allocations a
    join public.order_items oi on oi.id = a.order_item_id
    join public.molds m on m.id = a.mold_id
    where a.organization_id = p_org_id and a.status in ('planned','in_progress')
      and oi.piece_type_id = v_id
      and m.catalog_code is not null
      and not (m.catalog_code = any(array_remove(array[v_arm, v_bed, v_side], null)))
  ) then
    raise exception 'Não é possível trocar os moldes enquanto houver alocação de produção ativa.';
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

  delete from public.piece_type_molds where organization_id = p_org_id and piece_type_id = v_id;
  if v_kind = 'braco' then
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values (p_org_id, v_id, 'braco', v_arm);
  else
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values (p_org_id, v_id, 'leito', v_bed), (p_org_id, v_id, 'lateral', v_side);
  end if;

  delete from public.mold_piece_types where organization_id = p_org_id and piece_type_id = v_id;
  insert into public.mold_piece_types (organization_id, mold_id, piece_type_id)
  select p_org_id, m.id, v_id
  from public.molds m
  join public.piece_type_molds requirements
    on requirements.organization_id = p_org_id and requirements.piece_type_id = v_id
    and requirements.catalog_code = m.catalog_code
  where m.organization_id = p_org_id and m.status <> 'retirado'
  on conflict (mold_id, piece_type_id) do nothing;

  return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.enforce_project_item_coverage_after_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org_id uuid;
  v_order_id uuid;
begin
  if tg_table_name = 'engineering_projects' then
    if tg_op <> 'DELETE' then
      perform public.assert_project_item_coverage(new.organization_id, new.order_id);
    end if;
    return null;
  end if;
  if tg_op = 'DELETE' then
    v_org_id := old.organization_id;
    v_order_id := old.order_id;
  else
    v_org_id := new.organization_id;
    v_order_id := new.order_id;
  end if;
  perform public.assert_project_item_coverage(v_org_id, v_order_id);
  if tg_op = 'UPDATE' and old.order_id is distinct from new.order_id then
    perform public.assert_project_item_coverage(old.organization_id, old.order_id);
  end if;
  return null;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_mold(p_org_id uuid, p_record jsonb, p_piece_type_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid := nullif(p_record->>'id', '')::uuid;
  v_catalog_code text := nullif(trim(p_record->>'catalogCode'), '');
  v_status text := coalesce(nullif(p_record->>'status', ''), 'ativo');
  v_cycle integer := nullif(p_record->>'cycleMinutesPerUnit', '')::integer;
  v_catalog public.mold_catalog;
  v_row public.molds;
  v_code text;
  v_next integer;
begin
  if v_catalog_code is null then raise exception 'Selecione uma opção fixa do catálogo de moldes.'; end if;
  select * into v_catalog from public.mold_catalog where code = v_catalog_code;
  if not found then raise exception 'Molde não encontrado no catálogo fixo.'; end if;
  if v_cycle is not null and v_cycle <= 0 then raise exception 'O ciclo do molde precisa ser maior que zero.'; end if;
  if v_status not in ('ativo','manutencao','bloqueado','retirado') then raise exception 'Status do molde inválido.'; end if;

  if v_id is not null then
    if v_status <> 'ativo' and exists (
      select 1 from public.resource_allocations where organization_id = p_org_id and mold_id = v_id and status in ('planned','in_progress')
    ) then raise exception 'Cancele as alocações planejadas ou em andamento antes de bloquear o molde.'; end if;
    if v_status = 'retirado' and exists (
      select 1 from public.mold_preparations where organization_id = p_org_id and mold_id = v_id
        and status in ('planejada','em_andamento','aguardando_aprovacao')
    ) then raise exception 'Conclua ou cancele as preparações pendentes antes de retirar o molde.'; end if;
    if exists (
      select 1 from public.resource_allocations where organization_id = p_org_id and mold_id = v_id and status in ('planned','in_progress')
    ) and exists (select 1 from public.molds where id = v_id and catalog_code is distinct from v_catalog_code) then
      raise exception 'Não é possível trocar a medida de um molde com produção ativa.';
    end if;
    update public.molds set
      catalog_code = v_catalog_code,
      mold_type = v_catalog.mold_type,
      dimensions = v_catalog.measure_label || ' cm',
      name = v_catalog.mold_type || ' ' || v_catalog.measure_label || ' cm',
      cycle_minutes_per_unit = v_cycle,
      status = v_status,
      observations = nullif(trim(p_record->>'observations'), '')
    where id = v_id and organization_id = p_org_id
    returning * into v_row;
    if not found then raise exception 'Molde não encontrado.'; end if;
  else
    perform pg_advisory_xact_lock(hashtext(p_org_id::text || ':mold-catalog:' || v_catalog_code)::bigint);
    select count(*)::integer + 1 into v_next from public.molds
    where organization_id = p_org_id and catalog_code = v_catalog_code;
    v_code := v_catalog_code || '-' || lpad(v_next::text, greatest(3, length(v_next::text)), '0');
    insert into public.molds (
      organization_id, code, name, mold_type, dimensions, catalog_code,
      cycle_minutes_per_unit, status, observations
    ) values (
      p_org_id, v_code, v_catalog.mold_type || ' ' || v_catalog.measure_label || ' cm',
      v_catalog.mold_type, v_catalog.measure_label || ' cm', v_catalog_code,
      v_cycle, v_status, nullif(trim(p_record->>'observations'), '')
    ) returning * into v_row;
    v_id := v_row.id;
  end if;

  delete from public.mold_piece_types where organization_id = p_org_id and mold_id = v_id;
  insert into public.mold_piece_types (organization_id, mold_id, piece_type_id)
  select p_org_id, m.id, requirements.piece_type_id
  from public.piece_type_molds requirements
  where requirements.organization_id = p_org_id and requirements.catalog_code = v_catalog_code
  on conflict (mold_id, piece_type_id) do nothing;
  return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_mold_position(p_org_id uuid, p_code text, p_status text, p_configuration_kind text, p_braco_catalog_code text, p_leito_catalog_code text, p_lateral_catalog_code text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_row public.mold_positions;
  v_configuration text := nullif(trim(p_configuration_kind), '');
begin
  if p_code is null or p_code not in ('P01', 'P02', 'P03', 'P04') then
    raise exception 'Posição inválida.';
  end if;
  if p_status is null or p_status not in ('disponivel', 'em_preparacao', 'em_producao', 'em_manutencao') then
    raise exception 'Status da posição inválido.';
  end if;
  if v_configuration is not null and v_configuration <> 'placa' then
    raise exception 'A posição recebe formas do pedido ou pode ser uma bancada plana para placas.';
  end if;

  select * into v_row
  from public.mold_positions
  where organization_id = p_org_id and code = p_code
  for update;
  if not found then raise exception 'A posição não existe nesta unidade.'; end if;

  if v_row.status is distinct from p_status
    or v_row.configuration_kind is distinct from v_configuration
    or v_row.braco_catalog_code is not null
    or v_row.leito_catalog_code is not null
    or v_row.lateral_catalog_code is not null
    or v_row.notes is distinct from nullif(trim(p_notes), '') then
    update public.mold_positions
    set status = p_status,
        configuration_kind = v_configuration,
        braco_catalog_code = null,
        leito_catalog_code = null,
        lateral_catalog_code = null,
        notes = nullif(trim(p_notes), '')
    where id = v_row.id and organization_id = p_org_id
    returning * into v_row;
  end if;
  return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.inherit_order_work_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_work_client_id uuid;
  v_work_start_date date;
begin
  if new.work_id is not null then
    select client_id, start_date
      into v_work_client_id, v_work_start_date
    from public.works
    where id = new.work_id and organization_id = new.organization_id;

    if not found then
      raise exception 'Obra não encontrada nesta unidade.';
    end if;
    if v_work_start_date is null then
      raise exception 'Cadastre a data de início da obra antes de vincular o pedido.';
    end if;

    new.client_id := v_work_client_id;
    new.start_date := v_work_start_date;
  end if;

  if new.requested_due_date is not null and new.requested_due_date < new.start_date then
    raise exception 'O prazo solicitado não pode ser anterior à data de início do pedido.';
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_engineering_project_order_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.order_id is distinct from old.order_id and exists (
    select 1 from public.project_sections ps
    join public.project_section_items psi on psi.section_id = ps.id and psi.organization_id = ps.organization_id
    join public.order_items oi on oi.id = psi.order_item_id and oi.organization_id = psi.organization_id
    where ps.organization_id = old.organization_id and ps.project_id = old.id and oi.order_id <> new.order_id
  ) then
    raise exception 'O pedido do projeto não pode mudar enquanto suas seções contiverem itens de outro pedido.';
  end if;
  return new;
end;
$function$
;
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
      production_minutes_snapshot, sequence, observations
    ) values (
      p_org_id, v_id, v_piece_type_id, v_quantity, v_minutes, v_sequence,
      nullif(trim(v_item->>'observations'), '')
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
$function$
;
CREATE OR REPLACE FUNCTION public.save_plate_type(p_org_id uuid, p_record jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_id uuid := nullif(p_record->>'id', '')::uuid;
  v_code text := upper(nullif(trim(p_record->>'code'), ''));
  v_name text := nullif(trim(p_record->>'name'), '');
  v_x numeric := nullif(p_record->>'dimensionXcm', '')::numeric;
  v_y numeric := nullif(p_record->>'dimensionYcm', '')::numeric;
  v_z numeric := nullif(p_record->>'dimensionZcm', '')::numeric;
  v_production_minutes integer := nullif(p_record->>'productionMinutesPerUnit', '')::integer;
  v_row public.piece_types;
begin
  if v_code is null or v_name is null then raise exception 'Informe código e nome da placa.'; end if;
  if v_x is null or v_y is null or v_z is null or v_x <= 0 or v_y <= 0 or v_z <= 0 then
    raise exception 'Informe X, Y e Z maiores que zero, em centímetros.';
  end if;
  if v_production_minutes is null or v_production_minutes <= 0 then
    raise exception 'O tempo de produção registrado precisa ser maior que zero.';
  end if;
  if v_id is not null then
    if not exists (
      select 1 from public.piece_types pt
      where pt.id = v_id and pt.organization_id = p_org_id and pt.piece_kind = 'placa'
    ) then raise exception 'Só é possível editar uma placa já cadastrada como placa.'; end if;
    if exists (
      select 1 from public.production_orders po
      join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
      where po.organization_id = p_org_id and oi.piece_type_id = v_id and po.status in ('planned', 'in_progress')
    ) then raise exception 'A medida da placa não pode mudar enquanto houver produção planejada ou em andamento.'; end if;
    if exists (select 1 from public.piece_type_molds where organization_id = p_org_id and piece_type_id = v_id)
      or exists (select 1 from public.mold_piece_types where organization_id = p_org_id and piece_type_id = v_id) then
      raise exception 'Placa não pode ter vínculo com uma forma.';
    end if;
    update public.piece_types set
      code = v_code,
      name = v_name,
      piece_kind = 'placa',
      dimension_x_cm = v_x,
      dimension_y_cm = v_y,
      dimension_z_cm = v_z,
      dimensions = format('%s × %s × %s cm', v_x, v_y, v_z),
      volume_cm3 = v_x * v_y * v_z,
      volume_m3 = (v_x * v_y * v_z) / 1000000,
      weight_kg = (v_x * v_y * v_z * 2.5) / 1000,
      production_minutes_per_unit = v_production_minutes,
      observations = nullif(trim(p_record->>'observations'), '')
    where id = v_id and organization_id = p_org_id
    returning * into v_row;
  else
    insert into public.piece_types (
      organization_id, code, name, piece_kind, dimension_x_cm, dimension_y_cm, dimension_z_cm,
      dimensions, volume_cm3, volume_m3, weight_kg, production_minutes_per_unit, observations
    ) values (
      p_org_id, v_code, v_name, 'placa', v_x, v_y, v_z,
      format('%s × %s × %s cm', v_x, v_y, v_z), v_x * v_y * v_z,
      (v_x * v_y * v_z) / 1000000,
      (v_x * v_y * v_z * 2.5) / 1000,
      v_production_minutes, nullif(trim(p_record->>'observations'), '')
    ) returning * into v_row;
  end if;
  return to_jsonb(v_row);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.save_engineering_project_structure(p_org_id uuid, p_order_id uuid, p_sections jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_project public.engineering_projects;
  v_section public.project_sections;
  section_row jsonb;
  item_row jsonb;
  section_count integer := 0;
  item_count integer := 0;
  section_name_value text;
  sort_order_value smallint;
  item_id uuid;
  item_quantity integer;
begin
  if p_sections is null or jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'As seções do projeto precisam ser enviadas como uma lista.';
  end if;
  if jsonb_array_length(p_sections) = 0 or jsonb_array_length(p_sections) > 100 then
    raise exception 'Informe entre uma e cem seções para o projeto.';
  end if;
  if not exists (
    select 1 from public.orders o
    where o.organization_id = p_org_id and o.id = p_order_id and o.is_active = true
  ) then
    raise exception 'Pedido não encontrado ou inativo.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_sections) section
    group by lower(trim(section->>'sectionName'))
    having count(*) > 1
  ) then
    raise exception 'O nome de cada seção precisa ser único dentro do projeto.';
  end if;

  insert into public.engineering_projects (organization_id, order_id)
  values (p_org_id, p_order_id)
  on conflict (organization_id, order_id) do update set updated_at = now()
  returning * into v_project;

  for section_row in select value from jsonb_array_elements(p_sections) loop
    section_name_value := nullif(trim(section_row->>'sectionName'), '');
    sort_order_value := coalesce(nullif(section_row->>'sortOrder', '')::smallint, section_count + 1);
    if section_name_value is null or length(section_name_value) > 120 or sort_order_value < 1 then
      raise exception 'Cada seção precisa de um nome de até 120 caracteres e ordem positiva.';
    end if;
    if jsonb_typeof(section_row->'items') is distinct from 'array' then
      raise exception 'Os itens de cada seção precisam ser enviados como uma lista.';
    end if;
    if jsonb_array_length(section_row->'items') < 1 or jsonb_array_length(section_row->'items') > 500 then
      raise exception 'Cada seção precisa ter de um a quinhentos itens.';
    end if;

    insert into public.project_sections (organization_id, project_id, section_name, sort_order)
    values (p_org_id, v_project.id, section_name_value, sort_order_value)
    on conflict (organization_id, project_id, section_name)
    do update set sort_order = excluded.sort_order
    returning * into v_section;
    section_count := section_count + 1;
  end loop;

  -- O payload representa toda a divisão atual; limpar e recriar em uma
  -- transação permite mover itens entre seções sem ultrapassar limites no meio.
  delete from public.project_section_items psi
  using public.project_sections ps
  where ps.organization_id = psi.organization_id
    and ps.id = psi.section_id
    and ps.project_id = v_project.id;

  for section_row in select value from jsonb_array_elements(p_sections) loop
    select * into v_section from public.project_sections ps
    where ps.organization_id = p_org_id and ps.project_id = v_project.id
      and ps.section_name = trim(section_row->>'sectionName');
    for item_row in select value from jsonb_array_elements(section_row->'items') loop
      item_id := nullif(item_row->>'orderItemId', '')::uuid;
      item_quantity := nullif(item_row->>'quantity', '')::integer;
      if item_id is null or item_quantity is null or item_quantity < 1 then
        raise exception 'Cada item da seção precisa de pedido e quantidade positiva.';
      end if;
      insert into public.project_section_items (organization_id, section_id, order_item_id, quantity)
      values (p_org_id, v_section.id, item_id, item_quantity);
      item_count := item_count + 1;
    end loop;
  end loop;

  delete from public.project_sections ps
  where ps.organization_id = p_org_id and ps.project_id = v_project.id
    and not exists (
      select 1 from jsonb_array_elements(p_sections) desired
      where trim(desired->>'sectionName') = ps.section_name
    );

  -- A validação final permite movimentar itens entre seções nesta transação.
  perform public.assert_project_item_coverage(p_org_id, p_order_id);

  return jsonb_build_object(
    'projectId', v_project.id,
    'orderId', v_project.order_id,
    'sectionCount', section_count,
    'itemCount', item_count
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.delete_order_with_history(p_org_id uuid, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_had_plan boolean := false;
  v_snapshot jsonb;
  v_description text;
begin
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
$function$
;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.save_delay_adjustment(p_org_id uuid, p_order_id uuid, p_reason text, p_occurred_on date, p_adjusted_forecast_end date, p_recorded_by text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  previous_end date;
  impact integer;
  adjustment_id uuid;
  total_adjustment integer;
  planned_end date;
begin
  if nullif(trim(p_reason), '') is null then raise exception 'Informe o motivo do ajuste.'; end if;
  select max(po.forecast_end_date), max(po.planned_end_date)
  into previous_end, planned_end
  from public.production_orders po
  where po.organization_id = p_org_id and po.order_id = p_order_id and po.status <> 'cancelled';
  previous_end := coalesce(previous_end, planned_end);
  if previous_end is null then raise exception 'O pedido precisa ter produção planejada antes do ajuste.'; end if;
  if p_adjusted_forecast_end is null then raise exception 'Informe a nova data prevista.'; end if;
  impact := p_adjusted_forecast_end - previous_end;
  if impact = 0 then raise exception 'A nova data deve ser diferente da previsão atual.'; end if;

  insert into public.delay_adjustments (
    organization_id, order_id, reason, occurred_on, impact_days,
    previous_forecast_end, adjusted_forecast_end, recorded_by
  ) values (
    p_org_id, p_order_id, trim(p_reason), p_occurred_on, impact,
    previous_end, p_adjusted_forecast_end, nullif(trim(p_recorded_by), '')
  ) returning id into adjustment_id;
  select coalesce(sum(impact_days), 0)::integer into total_adjustment
  from public.delay_adjustments where organization_id = p_org_id and order_id = p_order_id;
  update public.production_orders
  set forecast_end_date = planned_end_date + total_adjustment
  where organization_id = p_org_id and order_id = p_order_id and status <> 'cancelled';

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (p_org_id, 'delay_adjustments', adjustment_id, 'created',
    coalesce(nullif(trim(p_recorded_by), ''), 'acesso-publico'),
    jsonb_build_object('orderId', p_order_id, 'reason', trim(p_reason), 'occurredOn', p_occurred_on,
      'impactDays', impact, 'previousForecastEnd', previous_end, 'adjustedForecastEnd', p_adjusted_forecast_end));
  return jsonb_build_object(
    'id', adjustment_id, 'orderId', p_order_id, 'impactDays', impact,
    'previousForecastEnd', previous_end, 'adjustedForecastEnd', p_adjusted_forecast_end
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.require_core_production_steps()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.status in ('planned', 'in_progress') and (
    not exists (select 1 from public.production_order_steps s
      where s.organization_id = new.organization_id and s.production_order_id = new.id and s.step_kind = 'concretagem')
    or not exists (select 1 from public.production_order_steps s
      where s.organization_id = new.organization_id and s.production_order_id = new.id and s.step_kind = 'cura')
  ) then
    raise exception 'A ordem de produção precisa registrar concretagem e cura com horários exatos.';
  end if;
  return null;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_project_section_parent_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.project_id is distinct from old.project_id and exists (
    select 1 from public.project_section_items psi
    join public.order_items oi on oi.id = psi.order_item_id and oi.organization_id = psi.organization_id
    join public.engineering_projects ep on ep.id = new.project_id and ep.organization_id = new.organization_id
    where psi.organization_id = old.organization_id and psi.section_id = old.id
      and oi.order_id <> ep.order_id
  ) then
    raise exception 'A seção não pode mudar de projeto enquanto seus itens pertencerem a outro pedido.';
  end if;
  return new;
end;
$function$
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
        and cd.date < v_cast_date
        and cd.is_working = true and cd.capacity_minutes > 0
      order by cd.date desc
      limit 5
    ) days;
    if v_prep_count <> 5 or v_step_date <> v_prep_first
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
CREATE OR REPLACE FUNCTION public.create_order_piece_registration(p_org_id uuid, p_registration jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_work jsonb := p_registration->'work';
  v_order jsonb := p_registration->'order';
  v_item jsonb := p_registration->'item';
  v_piece jsonb := p_registration->'piece';
  v_plans jsonb := p_registration->'plans';
  v_calendar_days jsonb := p_registration->'planningCalendarDays';
  v_mold_catalogs jsonb := v_piece->'moldCatalogs';
  v_order_id uuid := nullif(p_registration->>'orderId', '')::uuid;
  v_item_id uuid := nullif(p_registration->>'itemId', '')::uuid;
  v_piece_id uuid := nullif(p_registration->>'pieceId', '')::uuid;
  v_work_number text;
  v_work_name text;
  v_client_name text;
  v_address text;
  v_responsible_name text;
  v_work_start_date date;
  v_work_due_date date;
  v_order_start_date date;
  v_order_due_date date;
  v_order_status public.order_status;
  v_client_id uuid;
  v_work_id uuid;
  v_order_number text;
  v_next_order_number numeric;
  v_piece_code text;
  v_piece_name text;
  v_piece_kind text;
  v_piece_observations text;
  v_item_observations text;
  v_order_observations text;
  v_quantity integer;
  v_sequence integer;
  v_x numeric;
  v_y numeric;
  v_z numeric;
  v_volume_cm3 numeric := 0;
  v_volume_m3 numeric;
  v_weight_kg numeric;
  v_casting_minutes integer;
  v_catalog_count integer;
  v_catalog_code text;
  v_day jsonb;
  v_queue_result jsonb := '{}'::jsonb;
  v_target_commit jsonb;
  v_target_was_planned boolean := false;
  v_position_codes text[] := array[]::text[];
begin
  if p_org_id is null or p_registration is null or jsonb_typeof(p_registration) is distinct from 'object' then
    raise exception 'Envie a unidade e os dados do cadastro em formato valido.';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_org_id) then
    raise exception 'Unidade nao encontrada.';
  end if;

  -- Serializa a geracao de pedidos e o reuso/criacao da obra e do cliente.
  perform pg_advisory_xact_lock(hashtext(p_org_id::text), hashtext('create_order_piece_registration'));

  if jsonb_typeof(v_work) is distinct from 'object'
    or jsonb_typeof(v_order) is distinct from 'object'
    or jsonb_typeof(v_item) is distinct from 'object'
    or jsonb_typeof(v_piece) is distinct from 'object' then
    raise exception 'Obra, pedido, item e peca sao obrigatorios.';
  end if;
  if jsonb_typeof(v_plans) is distinct from 'array'
    or jsonb_typeof(v_calendar_days) is distinct from 'array' then
    raise exception 'Planos e dias do calendario precisam ser listas.';
  end if;
  if jsonb_array_length(v_plans) > 1000 or jsonb_array_length(v_calendar_days) > 5000 then
    raise exception 'O cadastro excede o limite de planos ou dias de calendario.';
  end if;
  if v_order_id is null or v_item_id is null or v_piece_id is null then
    raise exception 'Os identificadores do pedido, item e peca sao obrigatorios.';
  end if;

  v_work_number := upper(nullif(trim(v_work->>'workNumber'), ''));
  v_work_name := nullif(trim(v_work->>'name'), '');
  v_client_name := nullif(trim(v_work->>'clientName'), '');
  v_address := nullif(trim(v_work->>'address'), '');
  v_responsible_name := nullif(trim(v_work->>'responsibleName'), '');
  v_work_start_date := nullif(v_work->>'startDate', '')::date;
  v_work_due_date := nullif(v_work->>'requestedDueDate', '')::date;
  v_order_start_date := nullif(v_order->>'startDate', '')::date;
  v_order_due_date := nullif(v_order->>'requestedDueDate', '')::date;
  v_order_status := coalesce(nullif(v_order->>'status', ''), 'orcamento')::public.order_status;

  if v_work_number is null or length(v_work_number) > 80
    or v_work_name is null or length(v_work_name) > 180
    or v_client_name is null or length(v_client_name) > 180
    or v_address is null or length(v_address) > 300
    or v_responsible_name is null or length(v_responsible_name) > 180
    or v_work_start_date is null then
    raise exception 'Preencha numero, nome, cliente, endereco, responsavel e inicio da obra.';
  end if;
  if v_work_due_date is null or v_work_due_date < v_work_start_date then
    raise exception 'O prazo da obra deve ser informado e nao pode anteceder seu inicio.';
  end if;
  if v_order_start_date is distinct from v_work_start_date
    or v_order_due_date is distinct from v_work_due_date then
    raise exception 'As datas do pedido precisam corresponder as datas informadas para a obra.';
  end if;
  if v_order_status <> 'orcamento'::public.order_status then
    raise exception 'Um novo pedido deste cadastro deve iniciar como orcamento.';
  end if;

  v_quantity := nullif(v_item->>'quantity', '')::integer;
  v_sequence := coalesce(nullif(v_item->>'sequence', '')::integer, 1);
  if v_quantity is null or v_quantity < 1 or v_sequence <> 1 then
    raise exception 'Informe quantidade positiva e sequencia 1 para o novo item.';
  end if;

  v_piece_code := upper(nullif(trim(v_piece->>'code'), ''));
  v_piece_name := nullif(trim(v_piece->>'name'), '');
  v_piece_kind := nullif(trim(v_piece->>'pieceKind'), '');
  v_piece_observations := nullif(trim(v_piece->>'observations'), '');
  v_item_observations := nullif(trim(v_item->>'observations'), '');
  v_order_observations := nullif(trim(v_order->>'observations'), '');
  v_x := nullif(v_piece->>'dimensionXcm', '')::numeric;
  v_y := nullif(v_piece->>'dimensionYcm', '')::numeric;
  v_z := nullif(v_piece->>'dimensionZcm', '')::numeric;
  if v_piece_code is null or length(v_piece_code) > 60
    or v_piece_name is null or length(v_piece_name) > 180 then
    raise exception 'Informe codigo e nome validos para a peca.';
  end if;
  if v_piece_kind is null or v_piece_kind not in ('braco', 'pilar', 'viga') then
    raise exception 'O tipo da peca deve ser braco, pilar ou viga.';
  end if;
  if v_x is null or v_y is null or v_z is null
    or least(v_x, v_y, v_z) <= 0 or greatest(v_x, v_y, v_z) > 1000000 then
    raise exception 'Informe largura, comprimento e espessura positivos em centimetros.';
  end if;
  -- Recalcula o volume como prisma X x Y x Z; medidas informadas em centimetros.
  v_volume_cm3 := v_x * v_y * v_z;
  v_volume_m3 := v_volume_cm3 / 1000000;
  v_weight_kg := v_volume_cm3 * 2.5 / 1000;

  -- As colunas legadas de minutos por unidade registram somente a carga de
  -- concretagem no dia. Cura e acabamento compÃµem o tempo total nas etapas
  -- production_order_steps; a preparaÃ§Ã£o da forma Ã© planejada Ã  parte.
  select cc.numeric_value::integer into v_casting_minutes
  from public.calculation_constants cc
  where cc.organization_id = p_org_id
    and cc.constant_key = 'casting_duration_minutes'
    and cc.unit = 'min'
    and cc.numeric_value > 0
    and cc.numeric_value = trunc(cc.numeric_value)
    and cc.numeric_value <= 2147483647;
  if v_casting_minutes is null then
    raise exception 'Configure a duracao positiva da concretagem em minutos para esta unidade.';
  end if;

  if jsonb_typeof(v_mold_catalogs) is distinct from 'object' then
    raise exception 'Selecione a forma compativel com a peca.';
  end if;
  if v_piece_kind = 'braco' then
    v_catalog_code := nullif(trim(v_mold_catalogs->>'braco'), '');
    select count(*)::integer into v_catalog_count
    from public.mold_catalog c where c.code = v_catalog_code and c.mold_type = 'BRACO';
    if v_catalog_count <> 1 then
      raise exception 'Braco exige uma forma fixa BRACO valida do catalogo.';
    end if;
  else
    if nullif(trim(v_mold_catalogs->>'braco'), '') is not null then
      raise exception 'A forma fixa BRACO so e permitida para peca do tipo braco.';
    end if;
    select count(*)::integer into v_catalog_count
    from (values
      ('LEITO'::text, nullif(trim(v_mold_catalogs->>'leito'), '')),
      ('LATERAL'::text, nullif(trim(v_mold_catalogs->>'lateral'), ''))
    ) as required(mold_type, code)
    join public.mold_catalog c on c.mold_type = required.mold_type and c.code = required.code;
    if v_catalog_count <> 2 then
      raise exception 'Pilar e viga exigem formas LEITO e LATERAL validas do catalogo.';
    end if;
  end if;

  -- Usa ou cria o cliente sem introduzir uma tabela de clientes paralela.
  select c.id into v_client_id
  from public.clients c
  where c.organization_id = p_org_id and c.is_active = true
    and lower(trim(c.name)) = lower(v_client_name)
  order by c.created_at, c.id
  limit 1
  for update;
  if v_client_id is null then
    insert into public.clients (organization_id, name)
    values (p_org_id, v_client_name)
    returning id into v_client_id;
  end if;

  -- Reutiliza a obra pelo numero; a trigger da migration 008 sincroniza pedidos existentes.
  select w.id into v_work_id
  from public.works w
  where w.organization_id = p_org_id and w.work_number = v_work_number
  for update;
  if v_work_id is null then
    insert into public.works (
      organization_id, work_number, name, client_id, address, responsible_name,
      start_date, requested_due_date, status
    ) values (
      p_org_id, v_work_number, v_work_name, v_client_id, v_address, v_responsible_name,
      v_work_start_date, v_work_due_date, 'planejamento'
    ) returning id into v_work_id;
  else
    update public.works set
      name = v_work_name,
      client_id = v_client_id,
      address = v_address,
      responsible_name = v_responsible_name,
      start_date = v_work_start_date,
      requested_due_date = v_work_due_date,
      is_active = true
    where id = v_work_id and organization_id = p_org_id;
  end if;
  v_order_number := public.generate_order_number(p_org_id);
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

  if v_piece_kind = 'braco' then
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values (p_org_id, v_piece_id, 'braco', v_mold_catalogs->>'braco');
  else
    insert into public.piece_type_molds (organization_id, piece_type_id, role, catalog_code)
    values
      (p_org_id, v_piece_id, 'leito', v_mold_catalogs->>'leito'),
      (p_org_id, v_piece_id, 'lateral', v_mold_catalogs->>'lateral');
  end if;

  insert into public.orders (
    id, organization_id, order_number, work_id, client_id,
    start_date, requested_due_date, status, observations
  ) values (
    v_order_id, p_org_id, v_order_number, v_work_id, v_client_id,
    v_work_start_date, v_work_due_date, v_order_status, v_order_observations
  );
  insert into public.order_items (
    id, organization_id, order_id, piece_type_id, quantity,
    production_minutes_snapshot, sequence, observations
  ) values (
    v_item_id, p_org_id, v_order_id, v_piece_id, v_quantity,
    v_casting_minutes, v_sequence, v_item_observations
  );

  -- O planejador calcula sem gravar; a RPC persiste os dias usados no mesmo commit.
  for v_day in select value from jsonb_array_elements(v_calendar_days)
  loop
    insert into public.calendar_days (
      organization_id, date, is_working, capacity_minutes, source, exception_id, note, generated_at
    ) values (
      p_org_id,
      (v_day->>'date')::date,
      (v_day->>'is_working')::boolean,
      (v_day->>'capacity_minutes')::integer,
      coalesce(nullif(v_day->>'source', ''), 'regra'),
      nullif(v_day->>'exception_id', '')::uuid,
      nullif(trim(v_day->>'note'), ''),
      now()
    )
    on conflict (organization_id, date) do update set
      is_working = excluded.is_working,
      capacity_minutes = excluded.capacity_minutes,
      source = excluded.source,
      exception_id = excluded.exception_id,
      note = excluded.note,
      generated_at = excluded.generated_at;
  end loop;

  if jsonb_array_length(v_plans) > 0 then
    v_queue_result := public.commit_planning_queue(p_org_id, v_plans);
    select exists (
      select 1 from jsonb_array_elements(v_plans) as plan(value)
      where plan.value->>'orderId' = v_order_id::text
    ) into v_target_was_planned;
    select result.value into v_target_commit
    from jsonb_array_elements(coalesce(v_queue_result->'orders', '[]'::jsonb)) as result(value)
    where result.value->>'orderId' = v_order_id::text;
  end if;

  select coalesce(array_agg(distinct mp.code order by mp.code), array[]::text[])
  into v_position_codes
  from public.production_orders po
  join public.allocations a
    on a.organization_id = po.organization_id and a.production_order_id = po.id
  join public.mold_positions mp
    on mp.organization_id = a.organization_id and mp.id = a.mold_position_id
  where po.organization_id = p_org_id and po.order_id = v_order_id;

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (
    p_org_id, 'orders', v_order_id, 'registered_with_piece', 'acesso-publico',
    jsonb_build_object(
      'orderNumber', v_order_number, 'workId', v_work_id,
      'itemId', v_item_id, 'pieceId', v_piece_id, 'positionCodes', to_jsonb(v_position_codes)
    )
  );

  return jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'workId', v_work_id,
    'pieceId', v_piece_id,
    'itemId', v_item_id,
    'positionCodes', to_jsonb(v_position_codes),
    'planning', jsonb_build_object(
      'committed', true,
      'waitingForPosition', not v_target_was_planned,
      'plannedUnitCount', coalesce(nullif(v_target_commit->>'unitCount', '')::integer, 0)
    )
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_allocation_compatibility_and_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_kind text;
  v_piece_type_id uuid;
  v_position_configuration text;
  v_position_status text;
  v_timezone text;
  v_catalog_code text;
  v_start timestamptz;
  v_end timestamptz;
  v_cast_start timestamptz;
  v_cast_end timestamptz;
  v_cure_end timestamptz;
  v_prepare_start timestamptz;
  v_daily_model boolean := false;
begin
  if new.status not in ('planned', 'in_progress') then return new; end if;

  if tg_op = 'UPDATE'
    and old.occupied_from_at is null and old.occupied_until_at is null
    and new.occupied_from_at is null and new.occupied_until_at is null
    and new.mold_position_id = old.mold_position_id
    and new.scheduled_date = old.scheduled_date
    and new.production_order_id = old.production_order_id
    and new.organization_id = old.organization_id
    and not exists (
      select 1 from public.production_order_steps s
      where s.organization_id = old.organization_id and s.production_order_id = old.production_order_id
    ) then
    return new;
  end if;

  if new.occupied_from_at is null or new.occupied_until_at is null then
    raise exception 'Uma alocação ativa precisa registrar os horários exatos de ocupação da posição.';
  end if;

  select pt.piece_kind, pt.id, mp.configuration_kind, mp.status
  into v_kind, v_piece_type_id, v_position_configuration, v_position_status
  from public.production_orders po
  join public.order_items oi on oi.id = po.order_item_id and oi.organization_id = po.organization_id
  join public.piece_types pt on pt.id = oi.piece_type_id and pt.organization_id = oi.organization_id
  join public.mold_positions mp on mp.id = new.mold_position_id and mp.organization_id = new.organization_id
  where po.id = new.production_order_id and po.organization_id = new.organization_id;
  if not found then raise exception 'Produção ou posição não pertence à unidade informada.'; end if;
  if v_position_status = 'em_manutencao' then raise exception 'A posição está em manutenção.'; end if;

  perform pg_advisory_xact_lock(hashtext(v_piece_type_id::text)::bigint);
  for v_catalog_code in
    select ptm.catalog_code from public.piece_type_molds ptm
    where ptm.organization_id = new.organization_id and ptm.piece_type_id = v_piece_type_id
    order by ptm.catalog_code
  loop
    perform pg_advisory_xact_lock(hashtext('mold_catalog:' || v_catalog_code)::bigint);
  end loop;

  if v_kind = 'braco' then
    if v_position_configuration = 'placa' then
      raise exception 'A posição está reservada como bancada plana para placas.';
    end if;
    if not exists (
      select 1 from public.piece_type_molds ptm
      join public.mold_catalog mc on mc.code = ptm.catalog_code
      where ptm.organization_id = new.organization_id and ptm.piece_type_id = v_piece_type_id
        and ptm.role = 'braco' and mc.mold_type = 'BRACO'
    ) then raise exception 'O item do pedido precisa ter uma forma BRAÇO compatível antes da alocação.'; end if;
  elsif v_kind in ('pilar', 'viga') then
    if v_position_configuration = 'placa' then
      raise exception 'A posição está reservada como bancada plana para placas.';
    end if;
    if not exists (
      select 1 from public.piece_type_molds bed
      join public.mold_catalog bed_catalog on bed_catalog.code = bed.catalog_code and bed_catalog.mold_type = 'LEITO'
      join public.piece_type_molds side on side.organization_id = bed.organization_id
        and side.piece_type_id = bed.piece_type_id and side.role = 'lateral'
      join public.mold_catalog side_catalog on side_catalog.code = side.catalog_code and side_catalog.mold_type = 'LATERAL'
      where bed.organization_id = new.organization_id and bed.piece_type_id = v_piece_type_id and bed.role = 'leito'
    ) then raise exception 'O item do pedido precisa ter LEITO e LATERAL compatíveis antes da alocação.'; end if;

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
  elsif v_kind = 'placa' then
    if v_position_configuration is distinct from 'placa' or exists (
      select 1 from public.piece_type_molds ptm
      where ptm.organization_id = new.organization_id and ptm.piece_type_id = v_piece_type_id
    ) then raise exception 'A placa precisa de uma bancada plana e não pode ter formas vinculadas.'; end if;
  else
    raise exception 'Classifique o tipo da peça antes de programar sua produção.';
  end if;

  select cast_step.planned_start_at, cast_step.planned_end_at, cure_step.planned_end_at,
    prep_step.planned_start_at,
    (cure_step.duration_minutes = po.curing_days * 1440)
  into v_cast_start, v_cast_end, v_cure_end, v_prepare_start, v_daily_model
  from public.production_orders po
  join public.production_order_steps cast_step
    on cast_step.organization_id = po.organization_id and cast_step.production_order_id = po.id
    and cast_step.step_kind = 'concretagem'
  join public.production_order_steps cure_step
    on cure_step.organization_id = po.organization_id and cure_step.production_order_id = po.id
    and cure_step.step_kind = 'cura'
  left join public.production_order_steps prep_step
    on prep_step.organization_id = po.organization_id and prep_step.production_order_id = po.id
    and prep_step.step_kind = 'preparacao'
  where po.organization_id = new.organization_id and po.id = new.production_order_id;
  if v_cast_start is null or v_cast_end is null or v_cure_end is null then
    raise exception 'Planeje concretagem e cura antes de alocar a posição.';
  end if;

  if coalesce(v_daily_model, false) then
    if new.occupied_from_at is distinct from coalesce(v_prepare_start, v_cast_start)
      or new.occupied_until_at is distinct from v_cast_end then
      raise exception 'A posição deve ficar reservada da preparação até o fim da concretagem; a cura ocorre fora dela.';
    end if;
  elsif new.occupied_from_at > v_cast_start or new.occupied_until_at < v_cure_end then
    raise exception 'A alocação histórica deve cobrir concretagem e cura.';
  end if;

  select o.timezone into v_timezone from public.organizations o where o.id = new.organization_id;
  v_start := new.occupied_from_at;
  v_end := new.occupied_until_at;
  if v_end <= v_start then raise exception 'O intervalo de ocupação da posição é inválido.'; end if;

  perform pg_advisory_xact_lock(hashtext(new.mold_position_id::text)::bigint);
  if exists (
    select 1 from public.allocations a
    where a.organization_id = new.organization_id and a.mold_position_id = new.mold_position_id
      and a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and a.status in ('planned', 'in_progress')
      and (a.scheduled_date = new.scheduled_date
        or (v_start < coalesce(a.occupied_until_at, timezone(v_timezone, (a.scheduled_date + 1)::timestamp))
          and v_end > coalesce(a.occupied_from_at, timezone(v_timezone, a.scheduled_date::timestamp))))
  ) then raise exception 'A posição já está ocupada durante o intervalo solicitado.'; end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_mold_position_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_configuration_changed boolean;
begin
  if new.configuration_kind is null then
    if new.braco_catalog_code is not null or new.leito_catalog_code is not null or new.lateral_catalog_code is not null then
      raise exception 'Uma posição sem configuração não pode apontar para medidas de forma.';
    end if;
  elsif new.configuration_kind = 'braco' then
    if new.braco_catalog_code is null or new.leito_catalog_code is not null or new.lateral_catalog_code is not null
      or not exists (select 1 from public.mold_catalog where code = new.braco_catalog_code and mold_type = 'BRACO') then
      raise exception 'A posição de braço exige somente uma medida BRAÇO válida.';
    end if;
  elsif new.configuration_kind = 'pilar_viga' then
    if new.braco_catalog_code is not null or new.leito_catalog_code is null or new.lateral_catalog_code is null
      or not exists (select 1 from public.mold_catalog where code = new.leito_catalog_code and mold_type = 'LEITO')
      or not exists (select 1 from public.mold_catalog where code = new.lateral_catalog_code and mold_type = 'LATERAL') then
      raise exception 'A posição de pilar/viga exige LEITO e LATERAL válidos.';
    end if;
  elsif new.configuration_kind = 'placa' then
    if new.braco_catalog_code is not null or new.leito_catalog_code is not null or new.lateral_catalog_code is not null then
      raise exception 'A posição de placa é uma bancada plana e não recebe forma.';
    end if;
  else
    raise exception 'Configuração de posição inválida.';
  end if;

  if tg_op = 'UPDATE' then
    v_configuration_changed :=
      new.configuration_kind is distinct from old.configuration_kind
      or new.braco_catalog_code is distinct from old.braco_catalog_code
      or new.leito_catalog_code is distinct from old.leito_catalog_code
      or new.lateral_catalog_code is distinct from old.lateral_catalog_code;
    if v_configuration_changed and exists (
      select 1 from public.allocations a
      join public.production_orders po on po.id = a.production_order_id and po.organization_id = a.organization_id
      where a.organization_id = old.organization_id and a.mold_position_id = old.id
        and a.status in ('planned', 'in_progress') and po.status in ('planned', 'in_progress')
    ) then
      raise exception 'Cancele ou reprograme as produções vinculadas antes de trocar a configuração da posição.';
    end if;
    if new.status is distinct from old.status and new.status <> 'em_producao' and exists (
      select 1 from public.allocations a
      join public.production_orders po on po.id = a.production_order_id and po.organization_id = a.organization_id
      where a.organization_id = old.organization_id and a.mold_position_id = old.id
        and a.status = 'in_progress' and po.status = 'in_progress'
    ) then
      raise exception 'A posição deve permanecer em produção enquanto houver concretagem em andamento.';
    end if;

    if v_configuration_changed or new.status is distinct from old.status or new.notes is distinct from old.notes then
      insert into public.mold_position_configuration_history (
        organization_id, mold_position_id, position_code, configuration_kind,
        braco_catalog_code, leito_catalog_code, lateral_catalog_code, status, notes,
        braco_measure_snapshot, leito_measure_snapshot, lateral_measure_snapshot
      )
      select old.organization_id, old.id, old.code, old.configuration_kind,
        old.braco_catalog_code, old.leito_catalog_code, old.lateral_catalog_code, old.status, old.notes,
        b.measure_label, l.measure_label, s.measure_label
      from (select 1) seed
      left join public.mold_catalog b on b.code = old.braco_catalog_code
      left join public.mold_catalog l on l.code = old.leito_catalog_code
      left join public.mold_catalog s on s.code = old.lateral_catalog_code;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_project_section_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_project_order_id uuid;
  v_requested_quantity integer;
  v_allocated_quantity integer;
begin
  select ep.order_id into v_project_order_id
  from public.project_sections ps
  join public.engineering_projects ep
    on ep.organization_id = ps.organization_id and ep.id = ps.project_id
  where ps.organization_id = new.organization_id and ps.id = new.section_id;
  if v_project_order_id is null then
    raise exception 'A seção do projeto não foi encontrada nesta unidade.';
  end if;

  select oi.quantity into v_requested_quantity
  from public.order_items oi
  where oi.organization_id = new.organization_id and oi.id = new.order_item_id
    and oi.order_id = v_project_order_id
  for update;
  if not found then
    raise exception 'O item precisa pertencer ao pedido vinculado ao projeto.';
  end if;

  select coalesce(sum(psi.quantity), 0)::integer into v_allocated_quantity
  from public.project_section_items psi
  where psi.organization_id = new.organization_id
    and psi.order_item_id = new.order_item_id
    and psi.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);
  if v_allocated_quantity + new.quantity > v_requested_quantity then
    raise exception 'A soma das quantidades nas seções não pode ultrapassar a quantidade do item pedido.';
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.assert_project_item_coverage(p_org_id uuid, p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not exists (
    select 1 from public.engineering_projects ep
    where ep.organization_id = p_org_id and ep.order_id = p_order_id
  ) then
    return;
  end if;
  if not exists (
    select 1 from public.order_items oi
    where oi.organization_id = p_org_id and oi.order_id = p_order_id
  ) then
    raise exception 'O projeto precisa distribuir ao menos um item do pedido.';
  end if;
  if exists (
    select 1
    from public.order_items oi
    left join (
      select psi.order_item_id, sum(psi.quantity)::integer as allocated_quantity
      from public.project_section_items psi
      join public.project_sections ps
        on ps.organization_id = psi.organization_id and ps.id = psi.section_id
      join public.engineering_projects ep
        on ep.organization_id = ps.organization_id and ep.id = ps.project_id
      where psi.organization_id = p_org_id and ep.order_id = p_order_id
      group by psi.order_item_id
    ) allocated on allocated.order_item_id = oi.id
    where oi.organization_id = p_org_id and oi.order_id = p_order_id
      and coalesce(allocated.allocated_quantity, 0) <> oi.quantity
  ) then
    raise exception 'Distribua toda a quantidade de cada item do pedido entre as seções do projeto.';
  end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.record_production_label_prints(p_org_id uuid, p_labels jsonb, p_idempotency_key uuid, p_actor_label text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entry jsonb;
  v_unit_id uuid;
  v_version integer;
  v_order_id uuid;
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
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    if v_unit_id = any(v_ids) then
      raise exception 'A lista contém a mesma unidade mais de uma vez.' using errcode = '22023';
    end if;
    v_ids := pg_catalog.array_append(v_ids, v_unit_id);
    v_versions := pg_catalog.array_append(v_versions, v_version);
  end loop;

  select pg_catalog.md5(p_org_id::text || E'\n' || v_actor || E'\n' ||
    coalesce(pg_catalog.string_agg(x.unit_id::text || ':' || x.version_number::text,
      E'\n' order by x.unit_id), ''))
  into v_fingerprint
  from pg_catalog.unnest(v_ids, v_versions) as x(unit_id, version_number);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_org_id::text || ':' || p_idempotency_key::text, 0)
  );

  -- Usa a mesma ordem de bloqueios da geração: pedido, depois unidade e
  -- etiqueta. Isso evita imprimir uma versão antiga e reduz risco de deadlock.
  for v_candidate_order_id in
    select distinct l.order_id
    from pg_catalog.unnest(v_ids, v_versions) as x(unit_id, version_number)
    join public.production_labels l on l.production_order_id = x.unit_id
      and l.version_number = x.version_number and l.organization_id = p_org_id
    order by l.order_id
  loop
    select o.id into v_order_id from public.orders o
    where o.organization_id = p_org_id and o.id = v_candidate_order_id
      and o.status in ('concluido', 'entregue')
    for share;
    if not found or not public.order_all_units_ready(p_org_id, v_candidate_order_id) then
      raise exception 'As etiquetas exigem um pedido concluído com todas as unidades prontas.' using errcode = '23514';
    end if;
  end loop;

  -- Mantém cada versão e unidade bloqueadas até terminar o registro.
  for v_entry in
    select pg_catalog.jsonb_build_object('productionOrderId', x.unit_id,
      'versionNumber', x.version_number)
    from pg_catalog.unnest(v_ids, v_versions) as x(unit_id, version_number)
    order by x.unit_id
  loop
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    select l.order_id into v_order_id
    from public.production_labels l
    join public.production_orders po on po.id = l.production_order_id
      and po.organization_id = l.organization_id
    where l.organization_id = p_org_id and l.production_order_id = v_unit_id
      and l.version_number = v_version and po.status = 'pronta'
    for share of po, l;
    if not found then
      raise exception 'A etiqueta não é a versão atual de uma unidade pronta de pedido concluído.' using errcode = '23514';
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
    from pg_catalog.unnest(v_ids, v_versions) as x(unit_id, version_number)
    order by x.unit_id
  loop
    v_unit_id := (v_entry->>'productionOrderId')::uuid;
    v_version := (v_entry->>'versionNumber')::integer;
    insert into public.production_label_print_events (
      organization_id, production_order_id, version_number,
      idempotency_key, request_fingerprint, printed_by
    ) values (p_org_id, v_unit_id, v_version,
      p_idempotency_key, v_fingerprint, v_actor);
  end loop;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) order by e.production_order_id), '[]'::jsonb)
    into v_events
  from public.production_label_print_events e
  where e.organization_id = p_org_id and e.idempotency_key = p_idempotency_key;
  return pg_catalog.jsonb_build_object('idempotent', false, 'events', v_events);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_order_item_project_quantity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_section_quantity integer;
begin
  if new.order_id is distinct from old.order_id and exists (
    select 1 from public.project_section_items psi
    where psi.organization_id = old.organization_id and psi.order_item_id = old.id
  ) then
    raise exception 'Um item vinculado às seções de engenharia não pode ser movido para outro pedido.';
  end if;
  if new.quantity is distinct from old.quantity then
    select coalesce(sum(psi.quantity), 0)::integer into v_section_quantity
    from public.project_section_items psi
    where psi.organization_id = old.organization_id and psi.order_item_id = old.id;
    if new.quantity < v_section_quantity then
      raise exception 'A quantidade do item não pode ficar abaixo da quantidade já distribuída nas seções.';
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.lock_piece_type_mold_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_piece_type_id uuid;
begin
  if tg_op = 'UPDATE' and new.organization_id is distinct from old.organization_id then
    raise exception 'A organização do vínculo de forma não pode ser alterada.';
  end if;
  if tg_op = 'UPDATE' and new.piece_type_id is distinct from old.piece_type_id then
    if old.piece_type_id < new.piece_type_id then
      perform pg_advisory_xact_lock(hashtext(old.piece_type_id::text)::bigint);
      perform pg_advisory_xact_lock(hashtext(new.piece_type_id::text)::bigint);
    else
      perform pg_advisory_xact_lock(hashtext(new.piece_type_id::text)::bigint);
      perform pg_advisory_xact_lock(hashtext(old.piece_type_id::text)::bigint);
    end if;
    if exists (
      select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id and o.organization_id = oi.organization_id
      where oi.organization_id = old.organization_id and oi.piece_type_id in (old.piece_type_id, new.piece_type_id)
        and o.status not in ('entregue'::public.order_status, 'cancelado'::public.order_status, 'concluido'::public.order_status)
    ) then
      raise exception 'A compatibilidade não pode ser movida enquanto a peça estiver vinculada a pedido não encerrado.';
    end if;
  else
    v_piece_type_id := case when tg_op = 'DELETE' then old.piece_type_id else new.piece_type_id end;
    perform pg_advisory_xact_lock(hashtext(v_piece_type_id::text)::bigint);
  end if;
  if tg_op = 'UPDATE' and (new.role is distinct from old.role or new.catalog_code is distinct from old.catalog_code)
    and exists (
      select 1 from public.order_items oi
      join public.orders o on o.id = oi.order_id and o.organization_id = oi.organization_id
      where oi.organization_id = old.organization_id and oi.piece_type_id = old.piece_type_id
        and o.status not in ('entregue'::public.order_status, 'cancelado'::public.order_status, 'concluido'::public.order_status)
    ) then
    raise exception 'A compatibilidade da peça não pode mudar enquanto estiver vinculada a pedido não encerrado.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_piece_type_mold_active_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_organization_id uuid;
  v_piece_type_id uuid;
  v_role text;
  v_catalog_code text;
  v_current_code text;
begin
  if tg_op = 'DELETE' then
    v_organization_id := old.organization_id;
    v_piece_type_id := old.piece_type_id;
    v_role := old.role;
    v_catalog_code := old.catalog_code;
  else
    v_organization_id := new.organization_id;
    v_piece_type_id := new.piece_type_id;
    v_role := new.role;
    v_catalog_code := new.catalog_code;
  end if;
  if exists (
    select 1
    from public.order_items oi
    join public.orders o on o.id = oi.order_id and o.organization_id = oi.organization_id
    where oi.organization_id = v_organization_id and oi.piece_type_id = v_piece_type_id
      and o.status not in ('entregue'::public.order_status, 'cancelado'::public.order_status, 'concluido'::public.order_status)
  ) then
    select ptm.catalog_code into v_current_code
    from public.piece_type_molds ptm
    where ptm.organization_id = v_organization_id
      and ptm.piece_type_id = v_piece_type_id and ptm.role = v_role;
    if not found or v_current_code is distinct from v_catalog_code then
      raise exception 'A compatibilidade da peça não pode mudar enquanto estiver vinculada a um pedido não encerrado.';
    end if;
  end if;
  return null;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_mold_catalog_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform pg_advisory_xact_lock(hashtext('mold_catalog:' || old.code)::bigint);
  if new.code is distinct from old.code or new.mold_type is distinct from old.mold_type then
    raise exception 'O código e o tipo da forma são identificadores estáveis; edite apenas a medida ou a ordem.';
  end if;
  if new.measure_label is distinct from old.measure_label and exists (
    select 1
    from public.mold_positions mp
    join public.allocations a on a.mold_position_id = mp.id and a.organization_id = mp.organization_id
    join public.production_orders po on po.id = a.production_order_id and po.organization_id = a.organization_id
    where a.status in ('planned', 'in_progress')
      and po.status in ('planned', 'in_progress')
      and old.code = any(array_remove(array[mp.braco_catalog_code, mp.leito_catalog_code, mp.lateral_catalog_code], null))
  ) then
    raise exception 'A medida de uma forma não pode mudar enquanto uma produção planejada ou em andamento a utiliza.';
  end if;
  if new.measure_label is distinct from old.measure_label and exists (
    select 1
    from public.piece_type_molds ptm
    join public.order_items oi on oi.piece_type_id = ptm.piece_type_id and oi.organization_id = ptm.organization_id
    join public.orders o on o.id = oi.order_id and o.organization_id = oi.organization_id
    where ptm.catalog_code = old.code
      and o.status not in ('entregue'::public.order_status, 'cancelado'::public.order_status, 'concluido'::public.order_status)
  ) then
    raise exception 'A medida de uma forma não pode mudar enquanto estiver vinculada a um pedido não encerrado.';
  end if;
  if new.measure_label is distinct from old.measure_label and exists (
    select 1
    from public.molds m
    join public.resource_allocations ra on ra.mold_id = m.id and ra.organization_id = m.organization_id
    where m.catalog_code = old.code and ra.status in ('planned', 'in_progress')
  ) then
    raise exception 'A medida de uma forma não pode mudar enquanto houver alocação operacional ativa.';
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.audit_mold_catalog_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.measure_label is distinct from old.measure_label or new.sort_order is distinct from old.sort_order then
    insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
    select o.id, 'mold_catalog', null, 'updated', 'acesso-publico',
      jsonb_build_object('code', new.code, 'oldMeasure', old.measure_label, 'newMeasure', new.measure_label,
        'oldSortOrder', old.sort_order, 'newSortOrder', new.sort_order)
    from public.organizations o;
    if new.measure_label is distinct from old.measure_label then
      update public.molds
      set name = initcap(new.mold_type) || ' ' || new.measure_label,
          dimensions = new.measure_label || ' cm'
      where catalog_code = new.code;
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.validate_piece_type_mold_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare kind text;
begin
  select piece_kind into kind from public.piece_types where organization_id=new.organization_id and id=new.piece_type_id;
  if not found or kind is null then raise exception 'Tipo de peça não encontrado nesta unidade.'; end if;
  if (new.role='braco' and kind<>'braco') or (new.role in ('leito','lateral') and kind not in ('pilar','viga'))
    or (new.role='calha' and kind<>'calha') or kind='placa' then raise exception 'Forma incompatível com o tipo de peça.'; end if;
  return new;
end; $function$
;
CREATE OR REPLACE FUNCTION public.audit_calculation_constant_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org_id uuid;
  v_id uuid;
  v_payload jsonb;
begin
  if tg_op = 'DELETE' then
    v_org_id := old.organization_id;
    v_id := old.id;
    v_payload := jsonb_build_object('constantKey', old.constant_key, 'oldValue', old.numeric_value, 'unit', old.unit);
  elsif tg_op = 'INSERT' then
    v_org_id := new.organization_id;
    v_id := new.id;
    v_payload := jsonb_build_object('constantKey', new.constant_key, 'newValue', new.numeric_value, 'unit', new.unit);
  else
    v_org_id := new.organization_id;
    v_id := new.id;
    v_payload := jsonb_build_object('constantKey', new.constant_key, 'oldValue', old.numeric_value,
      'newValue', new.numeric_value, 'unit', new.unit);
  end if;
  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (v_org_id, 'calculation_constants', v_id, lower(tg_op), 'acesso-publico', v_payload);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.audit_status_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if (to_jsonb(new)->>'status') is distinct from (to_jsonb(old)->>'status') then
    insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
    values (
      (to_jsonb(new)->>'organization_id')::uuid,
      tg_table_name,
      (to_jsonb(new)->>'id')::uuid,
      'status_changed',
      'acesso-publico',
      jsonb_build_object('from', to_jsonb(old)->>'status', 'to', to_jsonb(new)->>'status')
    );
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.capture_order_approval_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'INSERT' then
    new.approved_at := case
      when new.status in ('aprovado', 'em_producao', 'atrasado') then now()
      else null
    end;
  elsif new.status = 'aprovado'
    and old.status not in ('aprovado', 'em_producao', 'atrasado') then
    -- Nova aprovação (inclusive após voltar a orçamento) ganha nova prioridade.
    new.approved_at := now();
  elsif new.status = 'orcamento' and old.status <> 'orcamento' then
    new.approved_at := null;
  elsif old.approved_at is null
    and new.status in ('aprovado', 'em_producao', 'atrasado') then
    -- Cobre pedidos históricos aprovados antes desta migration.
    new.approved_at := coalesce(old.updated_at, old.created_at, now());
  else
    -- Uma edição comum não pode reordenar a aprovação.
    new.approved_at := old.approved_at;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_order_header(p_org_id uuid, p_registration jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order_id uuid := nullif(p_registration->>'orderId', '')::uuid;
  v_work jsonb := p_registration->'work';
  v_client_name text;
  v_work_number text;
  v_work_name text;
  v_address text;
  v_responsible text;
  v_start date;
  v_due date;
  v_client_id uuid;
  v_work_id uuid;
  v_order_number text;
  v_next_number numeric;
begin
  if p_org_id is null or p_registration is null
    or jsonb_typeof(p_registration) is distinct from 'object' then
    raise exception 'Envie a unidade e os dados do pedido em formato válido.';
  end if;
  if not exists (select 1 from public.organizations where id = p_org_id) then
    raise exception 'Unidade não encontrada.';
  end if;
  if v_order_id is null then
    raise exception 'O identificador do pedido é obrigatório.';
  end if;

  -- Mantém a numeração PED estável quando dois pedidos são recebidos juntos.
  perform pg_advisory_xact_lock(hashtext(p_org_id::text), hashtext('create_order_header'));
  v_client_name := nullif(trim(coalesce(v_work->>'clientName', p_registration->>'clientName')), '');
  v_start := nullif(coalesce(v_work->>'startDate', p_registration->>'startDate'), '')::date;
  v_due := nullif(coalesce(v_work->>'requestedDueDate', p_registration->>'requestedDueDate'), '')::date;
  if v_client_name is null or length(v_client_name) > 180 then
    raise exception 'Informe um cliente válido para o pedido.';
  end if;
  if v_start is null or (v_due is not null and v_due < v_start) then
    raise exception 'Informe uma data de início válida e um prazo que não a anteceda.';
  end if;
  if exists (select 1 from public.orders where id = v_order_id) then
    raise exception 'Este identificador de pedido já foi utilizado.';
  end if;

  select c.id into v_client_id
  from public.clients c
  where c.organization_id = p_org_id and c.is_active = true
    and lower(trim(c.name)) = lower(v_client_name)
  order by c.created_at, c.id
  limit 1
  for update;
  if v_client_id is null then
    insert into public.clients (organization_id, name)
    values (p_org_id, v_client_name)
    returning id into v_client_id;
  end if;

  if jsonb_typeof(v_work) = 'object' then
    v_work_number := upper(nullif(trim(v_work->>'workNumber'), ''));
    v_work_name := nullif(trim(v_work->>'name'), '');
    v_address := nullif(trim(v_work->>'address'), '');
    v_responsible := nullif(trim(v_work->>'responsibleName'), '');
    if v_work_number is null or length(v_work_number) > 80
      or v_work_name is null or length(v_work_name) > 180 then
      raise exception 'Informe número e nome válidos para a obra vinculada.';
    end if;
    if length(coalesce(v_address, '')) > 300 or length(coalesce(v_responsible, '')) > 180 then
      raise exception 'Endereço ou responsável ultrapassa o limite permitido.';
    end if;

    select w.id into v_work_id
    from public.works w
    where w.organization_id = p_org_id and upper(w.work_number) = v_work_number
    for update;
    if v_work_id is null then
      insert into public.works (
        organization_id, work_number, name, client_id, address, responsible_name,
        start_date, requested_due_date, status
      ) values (
        p_org_id, v_work_number, v_work_name, v_client_id, v_address, v_responsible,
        v_start, v_due, 'planejamento'
      ) returning id into v_work_id;
    else
      update public.works set
        name = v_work_name,
        client_id = v_client_id,
        address = v_address,
        responsible_name = v_responsible,
        start_date = v_start,
        requested_due_date = v_due,
        is_active = true
      where organization_id = p_org_id and id = v_work_id;
    end if;
  elsif jsonb_typeof(v_work) is not distinct from 'null' or v_work is null then
    v_work_id := null;
  else
    raise exception 'A obra do pedido precisa ser um objeto ou nula.';
  end if;
  v_order_number := public.generate_order_number(p_org_id);
  insert into public.orders (
    id, organization_id, order_number, work_id, client_id,
    start_date, requested_due_date, status, observations
  ) values (
    v_order_id, p_org_id, v_order_number, v_work_id, v_client_id,
    v_start, v_due, 'orcamento', nullif(trim(p_registration->>'observations'), '')
  );

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
  values (
    p_org_id, 'orders', v_order_id, 'order_header_received', 'acesso-publico',
    jsonb_build_object('orderNumber', v_order_number, 'workId', v_work_id, 'clientId', v_client_id)
  );

  return jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'workId', v_work_id,
    'clientId', v_client_id,
    'startDate', v_start,
    'requestedDueDate', v_due
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.bump_factory_plan_revision(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_transaction_id xid8 := pg_catalog.pg_current_xact_id();
begin
  if p_organization_id is null or not exists (
    select 1 from public.organizations o where o.id = p_organization_id
  ) then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_organization_id::text, 0)
  );

  insert into public.factory_plan_revisions (
    organization_id, revision, last_transaction_id, updated_at
  ) values (p_organization_id, 1, v_transaction_id, pg_catalog.now())
  on conflict (organization_id) do update
    set revision = public.factory_plan_revisions.revision + 1,
        last_transaction_id = excluded.last_transaction_id,
        updated_at = excluded.updated_at
    where public.factory_plan_revisions.last_transaction_id
      is distinct from excluded.last_transaction_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.touch_factory_plan_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old jsonb;
  v_new jsonb;
  v_org_id uuid;
begin
  if tg_table_name = 'mold_catalog' then
    for v_org_id in select o.id from public.organizations o loop
      perform public.bump_factory_plan_revision(v_org_id);
    end loop;
  else
    if tg_op <> 'INSERT' then v_old := pg_catalog.to_jsonb(old); end if;
    if tg_op <> 'DELETE' then v_new := pg_catalog.to_jsonb(new); end if;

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
$function$
;
CREATE OR REPLACE FUNCTION public.factory_order_has_started_production(p_org_id uuid, p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    exists (
      select 1 from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = p_order_id
        and po.status in ('in_progress', 'done', 'pronta', 'scrapped')
    ) or exists (
      select 1 from public.production_order_steps s
      join public.production_orders po
        on po.organization_id = s.organization_id and po.id = s.production_order_id
      where po.organization_id = p_org_id and po.order_id = p_order_id
        and s.status in ('in_progress', 'done')
    ) or exists (
      select 1 from public.allocations a
      join public.production_orders po
        on po.organization_id = a.organization_id and po.id = a.production_order_id
      where po.organization_id = p_org_id and po.order_id = p_order_id
        and a.status in ('in_progress', 'done')
    ) or exists (
      select 1 from public.production_schedules ps
      where ps.organization_id = p_org_id and ps.order_id = p_order_id
        and ps.status in ('in_progress', 'done')
    );
$function$
;
CREATE OR REPLACE FUNCTION public.reset_factory_position_form(p_org_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_position_id uuid;
  v_reset_at timestamptz;
begin
  select mp.id into v_position_id
  from public.mold_positions mp
  where mp.organization_id = p_org_id and mp.code = p_code
    and mp.configuration_kind is distinct from 'placa'
  for update;
  if v_position_id is null then
    raise exception 'Posição de forma não encontrada.' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.allocations a
    where a.organization_id = p_org_id and a.mold_position_id = v_position_id
      and a.status in ('planned', 'in_progress')
  ) then
    raise exception 'Reprograme ou conclua as unidades reservadas antes de desmontar a forma.' using errcode = '40001';
  end if;
  update public.mold_positions mp
  set form_reset_at = pg_catalog.now()
  where mp.id = v_position_id and mp.organization_id = p_org_id
  returning mp.form_reset_at into v_reset_at;
  return pg_catalog.jsonb_build_object('positionCode', p_code, 'formResetAt', v_reset_at);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.guard_ready_unit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status = 'pronta' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    if not exists (select 1 from public.production_order_steps s
      where s.organization_id = new.organization_id and s.production_order_id = new.id and s.step_kind = 'concretagem')
      or not exists (select 1 from public.production_order_steps s
        where s.organization_id = new.organization_id and s.production_order_id = new.id and s.step_kind = 'cura')
      or not exists (select 1 from public.production_order_steps s
        where s.organization_id = new.organization_id and s.production_order_id = new.id and s.step_kind = 'acabamento')
      or exists (select 1 from public.production_order_steps s
        where s.organization_id = new.organization_id and s.production_order_id = new.id and s.status <> 'done') then
      raise exception 'A peça só fica pronta após concluir concretagem, cura, acabamento e todas as demais etapas registradas.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.commit_factory_simulation(p_org_id uuid, p_expected_revision bigint, p_approve_order_ids uuid[], p_plans jsonb, p_calendar_days jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current_revision bigint;
  v_plan jsonb;
  v_day jsonb;
  v_order_id uuid;
  v_commit jsonb;
  v_commit_results jsonb := '[]'::jsonb;
  v_requested integer := 0;
  v_scheduled integer := 0;
  v_approved integer := 0;
begin
  if p_plans is null or pg_catalog.jsonb_typeof(p_plans) <> 'array'
    or pg_catalog.jsonb_array_length(p_plans) > 30 then
    raise exception 'A confirmação aceita uma lista de até 30 pedidos.' using errcode = '22023';
  end if;
  if p_calendar_days is null or pg_catalog.jsonb_typeof(p_calendar_days) <> 'array'
    or pg_catalog.jsonb_array_length(p_calendar_days) > 20000 then
    raise exception 'O calendário enviado para confirmação é inválido.' using errcode = '22023';
  end if;
  if pg_catalog.cardinality(coalesce(p_approve_order_ids, '{}'::uuid[])) > 30 then
    raise exception 'Selecione até 30 orçamentos para aprovação.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('prelux-factory-plan:' || p_org_id::text, 0)
  );
  select r.revision into v_current_revision
  from public.factory_plan_revisions r
  where r.organization_id = p_org_id
  for update;
  if v_current_revision is null then raise exception 'Unidade sem revisão de Planejamento.' using errcode = '23503'; end if;
  if v_current_revision <> p_expected_revision then
    raise exception 'Os dados mudaram depois da simulação; atualize o Planejamento.' using errcode = '40001';
  end if;

  if (select pg_catalog.count(distinct selected.id) from pg_catalog.unnest(coalesce(p_approve_order_ids, '{}'::uuid[])) selected(id))
    <> pg_catalog.cardinality(coalesce(p_approve_order_ids, '{}'::uuid[])) then
    raise exception 'A lista contém orçamentos repetidos.' using errcode = '22023';
  end if;
  foreach v_order_id in array coalesce(p_approve_order_ids, '{}'::uuid[]) loop
    if not exists (
      select 1 from public.orders o where o.id = v_order_id
        and o.organization_id = p_org_id and o.is_active and o.status = 'orcamento'
    ) then raise exception 'Um orçamento selecionado não está mais disponível.' using errcode = '40001'; end if;
    if not exists (
      select 1 from pg_catalog.jsonb_array_elements(p_plans) plan_row(value)
      where (plan_row.value->>'orderId')::uuid = v_order_id
    ) then raise exception 'O orçamento selecionado não faz parte do cenário recalculado.' using errcode = '22023'; end if;
  end loop;

  for v_plan in select value from pg_catalog.jsonb_array_elements(p_plans) loop
    v_order_id := nullif(v_plan->>'orderId', '')::uuid;
    if v_order_id is null or pg_catalog.jsonb_typeof(v_plan->'plan') is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_plan->'plan'->'units') is distinct from 'array' then
      raise exception 'Cada pedido precisa conter um plano com uma lista de unidades.' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.orders o
      where o.id = v_order_id and o.organization_id = p_org_id and o.is_active
        and o.status in ('orcamento', 'aprovado', 'em_producao', 'atrasado')
    ) then raise exception 'Um pedido da simulação está encerrado ou não existe.' using errcode = '23503'; end if;
    if exists (
      select 1 from public.orders o where o.id = v_order_id and o.status = 'orcamento'
        and not (v_order_id = any(coalesce(p_approve_order_ids, '{}'::uuid[])))
    ) then raise exception 'Orçamentos só podem ser confirmados quando selecionados explicitamente.' using errcode = '42501'; end if;
    if public.factory_order_has_started_production(p_org_id, v_order_id) then
      raise exception 'Pedido com produção iniciada não pode ser reprogramado.' using errcode = '40001';
    end if;
  end loop;

  update public.orders o set status = 'aprovado'::public.order_status
  where o.organization_id = p_org_id and o.id = any(coalesce(p_approve_order_ids, '{}'::uuid[]));
  get diagnostics v_approved = row_count;

  for v_day in select value from pg_catalog.jsonb_array_elements(p_calendar_days) loop
    if nullif(v_day->>'date', '') is null
      or coalesce((v_day->>'capacity_minutes')::integer, -1) < 0
      or coalesce(v_day->>'source', 'regra') not in ('regra', 'excecao', 'manual') then
      raise exception 'O calendário contém um dia inválido.' using errcode = '22023';
    end if;
    insert into public.calendar_days (
      organization_id, date, is_working, capacity_minutes, source, exception_id, note, generated_at
    ) values (
      p_org_id, (v_day->>'date')::date, coalesce((v_day->>'is_working')::boolean, false),
      (v_day->>'capacity_minutes')::integer, coalesce(v_day->>'source', 'regra'),
      nullif(v_day->>'exception_id', '')::uuid, nullif(v_day->>'note', ''), pg_catalog.now()
    ) on conflict (organization_id, date) do update set
      is_working = excluded.is_working,
      capacity_minutes = excluded.capacity_minutes,
      source = excluded.source,
      exception_id = excluded.exception_id,
      note = excluded.note,
      generated_at = excluded.generated_at;
  end loop;

  -- Libera somente unidades ainda planejadas de pedidos sem início. Ordens,
  -- etapas e alocações iniciadas/concluídas permanecem intactas.
  delete from public.allocations a using public.production_orders po
  where a.production_order_id = po.id and a.organization_id = p_org_id
    and po.organization_id = p_org_id and a.status = 'planned' and po.status = 'planned'
    and not public.factory_order_has_started_production(p_org_id, po.order_id);
  delete from public.production_orders po
  where po.organization_id = p_org_id and po.status = 'planned'
    and not public.factory_order_has_started_production(p_org_id, po.order_id);
  delete from public.production_schedules ps
  where ps.organization_id = p_org_id and ps.status = 'planned'
    and not public.factory_order_has_started_production(p_org_id, ps.order_id);
  update public.orders o set planned_start_date = null, planned_end_date = null, forecast_end_date = null
  where o.organization_id = p_org_id
    and o.is_active and o.status in ('orcamento', 'aprovado', 'atrasado')
    and not public.factory_order_has_started_production(p_org_id, o.id);

  select public.commit_planning_queue(p_org_id, p_plans) into v_commit_results;

  for v_plan in select value from pg_catalog.jsonb_array_elements(p_plans) loop
    v_order_id := (v_plan->>'orderId')::uuid;
    update public.orders o set
      planned_start_date = nullif(v_plan->'plan'->>'effectiveStartDate', '')::date,
      planned_end_date = nullif(v_plan->'plan'->>'plannedEndDate', '')::date,
      forecast_end_date = nullif(v_plan->'plan'->>'forecastEndDate', '')::date
    where o.organization_id = p_org_id and o.id = v_order_id;
    v_scheduled := v_scheduled + pg_catalog.jsonb_array_length(v_plan->'plan'->'units');
  end loop;

  select coalesce(sum(oi.quantity), 0)::integer into v_requested
  from public.order_items oi
  where oi.organization_id = p_org_id
    and oi.order_id in (
      select (value->>'orderId')::uuid from pg_catalog.jsonb_array_elements(p_plans)
    );

  select r.revision into v_current_revision
  from public.factory_plan_revisions r where r.organization_id = p_org_id;
  return pg_catalog.jsonb_build_object(
    'approvedOrderCount', v_approved,
    'orderCount', pg_catalog.jsonb_array_length(p_plans),
    'scheduledUnitCount', v_scheduled,
    'requestedUnitCount', v_requested,
    'waitingUnitCount', greatest(v_requested - v_scheduled, 0),
    'revision', v_current_revision,
    'orders', v_commit_results
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.order_all_units_ready(p_org_id uuid, p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.order_items oi
    where oi.organization_id = p_org_id and oi.order_id = p_order_id
  ) and not exists (
    select 1 from public.order_items oi
    where oi.organization_id = p_org_id and oi.order_id = p_order_id
      and (select count(*) from public.production_orders po
        where po.organization_id = p_org_id and po.order_item_id = oi.id
          and po.status = 'pronta') <> oi.quantity
  ) and not exists (
    select 1 from public.production_orders po
    where po.organization_id = p_org_id and po.order_id = p_order_id
      and po.status not in ('pronta', 'cancelled')
  );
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
CREATE OR REPLACE FUNCTION public.generate_labels_on_order_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status = 'concluido' and old.status is distinct from new.status then
    perform public.ensure_order_labels(new.organization_id, new.id);
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.factory_installed_form_by_position(p_org_id uuid)
 RETURNS TABLE(mold_position_id uuid, mold_catalog_codes text[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with form_events as (
    select a.mold_position_id, a.mold_catalog_codes,
      coalesce(a.occupied_until_at, a.scheduled_date::timestamptz) as event_at,
      a.id as source_id
    from public.allocations a
    join public.production_orders po
      on po.organization_id = a.organization_id and po.id = a.production_order_id
    where a.organization_id = p_org_id and a.status <> 'cancelled'
      and pg_catalog.cardinality(a.mold_catalog_codes) > 0
      and (a.status = 'done' or po.status in ('done', 'pronta')
        or exists (select 1 from public.production_order_steps s
          where s.organization_id = po.organization_id and s.production_order_id = po.id
            and s.step_kind in ('preparacao', 'concretagem') and s.status = 'done'))
    union all
    select e.mold_position_id, e.mold_catalog_codes, e.occupied_until_at,
      e.source_allocation_id
    from public.withdrawn_unit_form_events e where e.organization_id = p_org_id
  )
  select distinct on (e.mold_position_id)
    e.mold_position_id, e.mold_catalog_codes
  from form_events e
  join public.mold_positions mp on mp.id = e.mold_position_id and mp.organization_id = p_org_id
  where mp.form_reset_at is null or e.event_at > mp.form_reset_at
  order by e.mold_position_id, e.event_at desc, e.source_id desc;
$function$
;
CREATE OR REPLACE FUNCTION public.delete_operation_record(p_org_id uuid, p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_piece public.piece_types;
  v_mold public.molds;
  v_had_plan boolean := false;
  v_description text;
begin
  if p_kind = 'order' then
    select * into v_order from public.orders
      where organization_id = p_org_id and id = p_id for update;
    if not found then raise exception 'Pedido não encontrado.' using errcode = 'P0002'; end if;
    if v_order.status in ('concluido', 'entregue')
      or public.factory_order_has_started_production(p_org_id, p_id)
      or exists (select 1 from public.production_labels l
        where l.organization_id = p_org_id and l.order_id = p_id) then
      raise exception 'Pedido com produção iniciada, concluída ou etiquetas não pode ser apagado. Preserve o histórico.' using errcode = '23514';
    end if;
    if exists (select 1 from public.resource_allocations a
      join public.order_items oi on oi.id = a.order_item_id
      where oi.organization_id = p_org_id and oi.order_id = p_id)
      or exists (select 1 from public.stock_movements sm
        where sm.organization_id = p_org_id and sm.order_id = p_id)
      or exists (select 1 from public.delay_adjustments da
        where da.organization_id = p_org_id and da.order_id = p_id) then
      raise exception 'Pedido com alocações, movimentações ou ajustes registrados não pode ser apagado.' using errcode = '23514';
    end if;
    select exists (select 1 from public.production_orders po
      where po.organization_id = p_org_id and po.order_id = p_id)
      into v_had_plan;
    v_description := coalesce(nullif(v_order.order_number, ''), p_id::text);
    delete from public.orders where organization_id = p_org_id and id = p_id;

  elsif p_kind = 'piece_type' then
    select * into v_piece from public.piece_types
      where organization_id = p_org_id and id = p_id for update;
    if not found then raise exception 'Peça não encontrada.' using errcode = 'P0002'; end if;
    if exists (select 1 from public.order_items oi
      where oi.organization_id = p_org_id and oi.piece_type_id = p_id)
      or exists (select 1 from public.production_schedules ps
        where ps.organization_id = p_org_id and ps.piece_type_id = p_id)
      or exists (select 1 from public.stock_movements sm
        where sm.organization_id = p_org_id and sm.piece_type_id = p_id)
      or exists (select 1 from public.stock_reservations sr
        where sr.organization_id = p_org_id and sr.piece_type_id = p_id) then
      raise exception 'Peça usada por pedido, produção ou estoque não pode ser apagada. Use Arquivar.' using errcode = '23514';
    end if;
    v_description := v_piece.code;
    delete from public.piece_types where organization_id = p_org_id and id = p_id;

  elsif p_kind = 'mold' then
    select * into v_mold from public.molds
      where organization_id = p_org_id and id = p_id for update;
    if not found then raise exception 'Forma não encontrada.' using errcode = 'P0002'; end if;
    if exists (select 1 from public.mold_preparations mp
      where mp.organization_id = p_org_id and mp.mold_id = p_id)
      or exists (select 1 from public.resource_allocations ra
        where ra.organization_id = p_org_id and ra.mold_id = p_id) then
      raise exception 'Forma com preparações ou alocações registradas não pode ser apagada. Use Retirar.' using errcode = '23514';
    end if;
    v_description := v_mold.code;
    delete from public.molds where organization_id = p_org_id and id = p_id;

  else
    raise exception 'Tipo de registro inválido.' using errcode = '22023';
  end if;

  insert into public.audit_logs (organization_id, entity_name, entity_id, action, payload)
    values (p_org_id, p_kind, p_id, 'delete',
      pg_catalog.jsonb_build_object('description', v_description, 'hadPlan', v_had_plan));
  return pg_catalog.jsonb_build_object('kind', p_kind, 'id', p_id, 'hadPlan', v_had_plan);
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
CREATE OR REPLACE FUNCTION public.capture_order_engineering_parameter_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_parameter_version_id uuid;
begin
  if tg_op = 'UPDATE' then
    if old.approved_at is not null
      and new.engineering_parameter_version_id is distinct from old.engineering_parameter_version_id then
      raise exception 'A versão de Engenharia de um pedido aprovado não pode ser alterada.';
    end if;
  end if;

  if new.status::text in ('aprovado', 'em_producao', 'atrasado', 'concluido', 'entregue')
    and (
      new.engineering_parameter_version_id is null
      or tg_op = 'INSERT'
      or (tg_op = 'UPDATE' and old.status::text = 'orcamento')
    ) then
    select epv.id
    into v_parameter_version_id
    from public.engineering_parameter_versions epv
    where epv.organization_id = new.organization_id
    order by epv.version_number desc
    limit 1;

    if v_parameter_version_id is null then
      raise exception 'Não há uma versão dos parâmetros de Engenharia para esta organização.';
    end if;

    new.engineering_parameter_version_id := v_parameter_version_id;
  end if;

  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.reject_engineering_parameter_version_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'Versões de parâmetros de Engenharia são imutáveis; crie uma nova versão.';
end;
$function$
;
CREATE OR REPLACE FUNCTION public.bump_optimistic_record_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.version := old.version + 1;
  return new;
end;
$function$
;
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
$function$
;
CREATE OR REPLACE FUNCTION public.commit_factory_simulation_idempotent(p_org_id uuid, p_expected_revision bigint, p_approve_order_ids uuid[], p_plans jsonb, p_calendar_days jsonb, p_idempotency_key uuid, p_request_fingerprint text, p_scenario jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_saved_fingerprint text;
  v_saved_response jsonb;
  v_commit_result jsonb;
  v_response jsonb;
begin
  if p_org_id is null or p_idempotency_key is null
    or p_request_fingerprint is null
    or pg_catalog.char_length(p_request_fingerprint) not between 1 and 2048
    or p_scenario is null or pg_catalog.jsonb_typeof(p_scenario) <> 'object' then
    raise exception 'A confirmação precisa de chave, identificação da solicitação e cenário válidos.'
      using errcode = '22023';
  end if;

  -- Serializa apenas repetições da mesma solicitação. A RPC original continua
  -- protegendo a fila da organização e comparando a revisão do cenário.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'prelux-factory-confirm:' || p_org_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  select receipt.request_fingerprint, receipt.response
    into v_saved_fingerprint, v_saved_response
  from public.factory_plan_confirmation_receipts receipt
  where receipt.organization_id = p_org_id
    and receipt.idempotency_key = p_idempotency_key
  for update;

  if found then
    if v_saved_fingerprint is distinct from p_request_fingerprint then
      raise exception 'Esta chave de confirmação já foi usada com outra solicitação.'
        using errcode = '23505';
    end if;
    return v_saved_response || pg_catalog.jsonb_build_object('replayed', true);
  end if;

  -- A gravação do plano e o recibo idempotente pertencem à mesma transação.
  v_commit_result := public.commit_factory_simulation(
    p_org_id,
    p_expected_revision,
    p_approve_order_ids,
    p_plans,
    p_calendar_days
  );
  v_response := pg_catalog.jsonb_build_object(
    'scenario', p_scenario,
    'result', v_commit_result,
    'replayed', false
  );

  insert into public.factory_plan_confirmation_receipts (
    organization_id,
    idempotency_key,
    request_fingerprint,
    response
  ) values (
    p_org_id,
    p_idempotency_key,
    p_request_fingerprint,
    v_response
  );

  return v_response;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.ensure_order_labels(p_org_id uuid, p_order_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_label record;
  v_current public.production_labels;
  v_version integer;
  v_count integer := 0;
begin
  select * into v_order from public.orders o
  where o.organization_id = p_org_id and o.id = p_order_id
  for update;
  if not found or v_order.status not in ('concluido', 'entregue')
    or not public.order_all_units_ready(p_org_id, p_order_id) then
    raise exception 'As etiquetas exigem um pedido concluído com todas as unidades prontas.' using errcode = '23514';
  end if;

  for v_label in
    select po.id as production_order_id, po.organization_id, po.order_id,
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
    where po.organization_id = p_org_id and po.order_id = p_order_id and po.status = 'pronta'
    order by po.id
  loop
    select * into v_current from public.production_labels l
    where l.production_order_id = v_label.production_order_id
      and l.organization_id = p_org_id
    for update;

    if not found then
      v_version := 1;
      insert into public.production_label_versions (
        organization_id, production_order_id, order_id, version_number,
        label_code, order_number, piece_code, piece_name, client_name,
        observations, generated_at
      ) values (
        p_org_id, v_label.production_order_id, v_label.order_id, v_version,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations, now()
      );
      insert into public.production_labels (
        production_order_id, organization_id, order_id, label_code,
        order_number, piece_code, piece_name, client_name, observations,
        version_number, generated_at
      ) values (
        v_label.production_order_id, p_org_id, v_label.order_id,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations,
        v_version, now()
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
        p_org_id, v_label.production_order_id, v_label.order_id, v_version,
        v_label.label_code, v_label.order_number, v_label.piece_code,
        v_label.piece_name, v_label.client_name, v_label.observations, now()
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
        generated_at = now()
      where production_order_id = v_label.production_order_id
        and organization_id = p_org_id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$function$
;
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
CREATE OR REPLACE FUNCTION public.fill_withdrawn_unit_form_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_allocation public.allocations;
  v_production_minutes integer;
begin
  select * into v_allocation
  from public.allocations a
  where a.organization_id = new.organization_id
    and a.id = new.source_allocation_id;
  if not found or v_allocation.production_order_id <> new.source_unit_id then
    raise exception 'A alocaÃ§Ã£o da forma retirada nÃ£o estÃ¡ disponÃ­vel.' using errcode = '23503';
  end if;

  select coalesce(
    nullif(po.production_minutes_snapshot, 0),
    nullif(oi.production_minutes_snapshot, 0),
    nullif(pt.production_minutes_per_unit, 0)
  )
  into v_production_minutes
  from public.production_orders po
  left join public.order_items oi
    on oi.organization_id = po.organization_id and oi.id = po.order_item_id
  left join public.piece_types pt
    on pt.organization_id = oi.organization_id and pt.id = oi.piece_type_id
  where po.organization_id = new.organization_id and po.id = new.source_unit_id;

  new.scheduled_date := v_allocation.scheduled_date;
  new.occupied_from_at := v_allocation.occupied_from_at;
  new.production_minutes_snapshot := v_production_minutes;
  new.casting_completed := v_allocation.status = 'done' or exists (
    select 1 from public.production_order_steps s
    where s.organization_id = new.organization_id
      and s.production_order_id = new.source_unit_id
      and s.step_kind = 'concretagem' and s.status = 'done'
  );
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.next_registration_code(p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_kind = 'work' then
    return lpad(nextval('public.prelux_work_number_seq'::regclass)::text, 6, '0');
  elsif p_kind = 'piece' then
    return lpad(nextval('public.prelux_piece_number_seq'::regclass)::text, 7, '0');
  end if;
  raise exception 'Tipo de numeração inválido.';
end;
$function$
;
CREATE OR REPLACE FUNCTION public.sync_work_fields_to_orders()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.client_id is not distinct from old.client_id
    and new.start_date is not distinct from old.start_date then
    return new;
  end if;

  -- Alterar o cliente da obra é permitido a qualquer momento. A data de início
  -- continua protegida quando já existe produção iniciada ou concluída.
  if new.start_date is distinct from old.start_date then
    if exists (
      select 1
      from public.orders o
      left join public.production_orders po
        on po.organization_id = o.organization_id and po.order_id = o.id
      left join public.production_schedules ps
        on ps.organization_id = o.organization_id and ps.order_id = o.id
      where o.organization_id = new.organization_id and o.work_id = new.id
        and (
          o.status in ('em_producao','concluido','entregue')
          or po.status in ('in_progress','done','scrapped')
          or ps.status in ('in_progress','done')
        )
    ) then
      raise exception 'Não é possível alterar a data de início depois que um pedido vinculado começou a produção.';
    end if;

    if exists (
      select 1 from public.orders o
      where o.organization_id = new.organization_id and o.work_id = new.id
        and (new.start_date is null or (o.requested_due_date is not null and o.requested_due_date < new.start_date))
    ) then
      raise exception 'A data da obra precisa ser informada e não pode ultrapassar o prazo solicitado de um pedido vinculado.';
    end if;
  end if;

  -- Os pedidos herdam o novo cliente mesmo quando já estão em produção.
  update public.orders o
  set client_id = new.client_id,
      start_date = new.start_date
  where o.organization_id = new.organization_id and o.work_id = new.id
    and (o.client_id is distinct from new.client_id or o.start_date is distinct from new.start_date);

  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.generate_order_number(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_bytes bytea;
  v_random numeric;
  v_code text;
  v_index integer;
begin
  if p_org_id is null then
    raise exception 'A unidade do pedido é obrigatória para gerar o número.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_org_id::text),
    pg_catalog.hashtext('generate_order_number')
  );

  loop
    v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    v_random := 0;
    for v_index in 0..4 loop
      v_random := v_random * 256 + pg_catalog.get_byte(v_bytes, v_index);
    end loop;

    v_code := '';
    for v_index in 1..8 loop
      v_code := pg_catalog.substr(v_alphabet, mod(v_random, 32)::integer + 1, 1) || v_code;
      v_random := trunc(v_random / 32);
    end loop;

    v_code := 'PED-' || pg_catalog.substr(v_code, 1, 4) || '-' || pg_catalog.substr(v_code, 5, 4);

    exit when not exists (
      select 1
      from public.orders o
      where o.organization_id = p_org_id
        and upper(o.order_number) = v_code
    );
  end loop;

  return v_code;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.keep_order_number_generated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'INSERT' then
    if new.order_number is null
      or new.order_number !~* '^PED-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$' then
      new.order_number := public.generate_order_number(new.organization_id);
    end if;
  elsif new.order_number is distinct from old.order_number then
    new.order_number := old.order_number;
  end if;

  return new;
end;
$function$
;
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
organization_id, order_id, piece_type_id, quantity, production_minutes_snapshot, sequence, observations
) values (
p_org_id, v_id, v_piece_type_id, v_quantity, v_minutes, v_sequence,
nullif(trim(v_item->>'observations'), '')
);
v_count := v_count + 1;
end loop;
insert into public.audit_logs (organization_id, entity_name, entity_id, action, actor_label, payload)
values (p_org_id, 'orders', v_id, case when v_count > 0 then 'saved_with_items' else 'saved' end, 'acesso-publico', p_order);
return to_jsonb(v_order);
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
end; $function$
;
CREATE OR REPLACE FUNCTION public.calculate_channel_metrics(p_geometry jsonb, p_density numeric DEFAULT 2500)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
end; $function$
;
CREATE OR REPLACE FUNCTION public.guard_channel_geometry()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.channel_geometry is distinct from old.channel_geometry then raise exception 'Cadastre outra forma para modificar o perfil ou as medidas da calha.'; end if;
  return new;
end; $function$
;
CREATE OR REPLACE FUNCTION public.save_channel_mold(p_org_id uuid, p_geometry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end; $function$
;
CREATE TRIGGER trg_organizations_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_calendar_settings_updated_at BEFORE UPDATE ON public.calendar_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_calendar_exceptions_updated_at BEFORE UPDATE ON public.calendar_exceptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_piece_categories_updated_at BEFORE UPDATE ON public.piece_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_piece_types_updated_at BEFORE UPDATE ON public.piece_types FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_clients_updated_at BEFORE UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_production_schedules_updated_at BEFORE UPDATE ON public.production_schedules FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_stock_reservations_updated_at BEFORE UPDATE ON public.stock_reservations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_works_updated_at BEFORE UPDATE ON public.works FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_molds_updated_at BEFORE UPDATE ON public.molds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_mold_preparations_updated_at BEFORE UPDATE ON public.mold_preparations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_resource_allocations_updated_at BEFORE UPDATE ON public.resource_allocations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_validate_resource_allocation BEFORE INSERT OR UPDATE ON public.resource_allocations FOR EACH ROW EXECUTE FUNCTION validate_resource_allocation();
CREATE TRIGGER guard_started_production_order_item_delete BEFORE DELETE ON public.order_items FOR EACH ROW EXECUTE FUNCTION guard_started_production_order_item_delete();
CREATE TRIGGER trg_orders_inherit_work_fields BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION inherit_order_work_fields();
CREATE TRIGGER trg_works_sync_order_fields AFTER UPDATE OF client_id, start_date ON public.works FOR EACH ROW EXECUTE FUNCTION sync_work_fields_to_orders();
CREATE TRIGGER trg_validate_mold_preparation BEFORE INSERT OR UPDATE ON public.mold_preparations FOR EACH ROW EXECUTE FUNCTION validate_mold_preparation();
CREATE TRIGGER trg_production_order_steps_updated_at BEFORE UPDATE ON public.production_order_steps FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_validate_production_order_step BEFORE INSERT OR UPDATE ON public.production_order_steps FOR EACH ROW EXECUTE FUNCTION validate_production_order_step();
CREATE CONSTRAINT TRIGGER trg_require_core_production_steps AFTER INSERT OR UPDATE ON public.production_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_core_production_steps();
CREATE TRIGGER trg_guard_mold_catalog_update BEFORE UPDATE ON public.mold_catalog FOR EACH ROW EXECUTE FUNCTION guard_mold_catalog_update();
CREATE TRIGGER trg_audit_mold_catalog_update AFTER UPDATE ON public.mold_catalog FOR EACH ROW EXECUTE FUNCTION audit_mold_catalog_update();
CREATE TRIGGER trg_calculation_constants_updated_at BEFORE UPDATE ON public.calculation_constants FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_audit_calculation_constant_change AFTER INSERT OR DELETE OR UPDATE ON public.calculation_constants FOR EACH ROW EXECUTE FUNCTION audit_calculation_constant_change();
CREATE TRIGGER trg_guard_engineering_project_order_change BEFORE UPDATE OF order_id ON public.engineering_projects FOR EACH ROW EXECUTE FUNCTION guard_engineering_project_order_change();
CREATE TRIGGER trg_guard_project_section_parent_change BEFORE UPDATE OF project_id ON public.project_sections FOR EACH ROW EXECUTE FUNCTION guard_project_section_parent_change();
CREATE TRIGGER trg_engineering_projects_updated_at BEFORE UPDATE ON public.engineering_projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_project_sections_updated_at BEFORE UPDATE ON public.project_sections FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_project_section_items_updated_at BEFORE UPDATE ON public.project_section_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_validate_project_section_item BEFORE INSERT OR UPDATE ON public.project_section_items FOR EACH ROW EXECUTE FUNCTION validate_project_section_item();
CREATE CONSTRAINT TRIGGER trg_project_item_coverage_project AFTER INSERT OR DELETE OR UPDATE ON public.engineering_projects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_project_item_coverage_after_change();
CREATE CONSTRAINT TRIGGER trg_project_item_coverage_order_item AFTER INSERT OR DELETE OR UPDATE ON public.order_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_project_item_coverage_after_change();
CREATE TRIGGER trg_guard_order_item_project_quantity BEFORE UPDATE OF order_id, quantity ON public.order_items FOR EACH ROW EXECUTE FUNCTION guard_order_item_project_quantity();
CREATE TRIGGER trg_validate_piece_type_mold_role BEFORE INSERT OR UPDATE ON public.piece_type_molds FOR EACH ROW EXECUTE FUNCTION validate_piece_type_mold_role();
CREATE TRIGGER trg_00_lock_piece_type_mold_mutation BEFORE INSERT OR DELETE OR UPDATE ON public.piece_type_molds FOR EACH ROW EXECUTE FUNCTION lock_piece_type_mold_mutation();
CREATE CONSTRAINT TRIGGER trg_guard_piece_type_mold_active_order AFTER INSERT OR DELETE OR UPDATE ON public.piece_type_molds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_piece_type_mold_active_order();
CREATE TRIGGER trg_validate_mold_position_change BEFORE INSERT OR UPDATE ON public.mold_positions FOR EACH ROW EXECUTE FUNCTION validate_mold_position_change();
CREATE TRIGGER trg_validate_allocation_compatibility_and_overlap BEFORE INSERT OR UPDATE ON public.allocations FOR EACH ROW EXECUTE FUNCTION validate_allocation_compatibility_and_overlap();
CREATE TRIGGER trg_orders_status_audit AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION audit_status_transition();
CREATE TRIGGER trg_production_orders_status_audit AFTER UPDATE OF status ON public.production_orders FOR EACH ROW EXECUTE FUNCTION audit_status_transition();
CREATE TRIGGER trg_capture_order_approval_time BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION capture_order_approval_time();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.works FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.piece_types FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.piece_type_molds FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.mold_positions FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.mold_catalog FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.calendar_settings FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.calendar_working_rules FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.calendar_exceptions FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.calendar_days FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.delay_adjustments FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.calculation_constants FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.production_orders FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.production_order_steps FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.allocations FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_touch_factory_plan_revision AFTER INSERT OR DELETE OR UPDATE ON public.production_schedules FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_snapshot_allocation_form BEFORE INSERT OR UPDATE OF production_order_id ON public.allocations FOR EACH ROW EXECUTE FUNCTION snapshot_allocation_form();
CREATE TRIGGER trg_reset_form_when_position_kind_changes BEFORE UPDATE ON public.mold_positions FOR EACH ROW EXECUTE FUNCTION reset_form_when_position_kind_changes();
CREATE TRIGGER trg_guard_ready_unit BEFORE INSERT OR UPDATE OF status ON public.production_orders FOR EACH ROW EXECUTE FUNCTION guard_ready_unit();
CREATE TRIGGER trg_guard_completed_order BEFORE INSERT OR UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION guard_completed_order();
CREATE TRIGGER trg_generate_labels_on_order_completion AFTER UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION generate_labels_on_order_completion();
CREATE TRIGGER trg_fill_withdrawn_unit_form_event BEFORE INSERT ON public.withdrawn_unit_form_events FOR EACH ROW EXECUTE FUNCTION fill_withdrawn_unit_form_event();
CREATE TRIGGER trg_engineering_versions_touch_factory_plan_revision AFTER INSERT ON public.engineering_parameter_versions FOR EACH ROW EXECUTE FUNCTION touch_factory_plan_revision();
CREATE TRIGGER trg_capture_order_engineering_parameter_version BEFORE INSERT OR UPDATE OF status, engineering_parameter_version_id ON public.orders FOR EACH ROW EXECUTE FUNCTION capture_order_engineering_parameter_version();
CREATE TRIGGER trg_reject_engineering_parameter_version_update BEFORE DELETE OR UPDATE ON public.engineering_parameter_versions FOR EACH ROW EXECUTE FUNCTION reject_engineering_parameter_version_mutation();
CREATE TRIGGER trg_orders_bump_version BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION bump_optimistic_record_version();
CREATE TRIGGER trg_piece_types_bump_version BEFORE UPDATE ON public.piece_types FOR EACH ROW EXECUTE FUNCTION bump_optimistic_record_version();
CREATE TRIGGER trg_production_orders_bump_version BEFORE UPDATE ON public.production_orders FOR EACH ROW EXECUTE FUNCTION bump_optimistic_record_version();
CREATE TRIGGER trg_mold_positions_bump_version BEFORE UPDATE ON public.mold_positions FOR EACH ROW EXECUTE FUNCTION bump_optimistic_record_version();
CREATE TRIGGER trg_validate_calendar_day_production_capacity BEFORE INSERT OR UPDATE OF is_working, capacity_minutes ON public.calendar_days FOR EACH ROW EXECUTE FUNCTION validate_calendar_day_production_capacity();
CREATE TRIGGER trg_validate_production_schedule_capacity BEFORE INSERT OR UPDATE OF organization_id, work_date, planned_minutes, status ON public.production_schedules FOR EACH ROW EXECUTE FUNCTION validate_production_schedule_capacity();
CREATE TRIGGER orders_keep_generated_number BEFORE INSERT OR UPDATE OF order_number ON public.orders FOR EACH ROW EXECUTE FUNCTION keep_order_number_generated();
CREATE TRIGGER guard_channel_geometry BEFORE UPDATE ON public.mold_catalog FOR EACH ROW EXECUTE FUNCTION guard_channel_geometry();

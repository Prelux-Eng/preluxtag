alter table public.production_order_steps add constraint production_order_steps_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_order_steps add constraint production_order_steps_organization_id_production_order_id_fkey FOREIGN KEY (organization_id, production_order_id) REFERENCES production_orders(organization_id, id) ON DELETE CASCADE;
alter table public.calculation_constants add constraint calculation_constants_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.engineering_projects add constraint engineering_projects_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.engineering_projects add constraint engineering_projects_organization_id_order_id_fkey FOREIGN KEY (organization_id, order_id) REFERENCES orders(organization_id, id) ON DELETE CASCADE;
alter table public.project_sections add constraint project_sections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.project_sections add constraint project_sections_organization_id_project_id_fkey FOREIGN KEY (organization_id, project_id) REFERENCES engineering_projects(organization_id, id) ON DELETE CASCADE;
alter table public.project_section_items add constraint project_section_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.project_section_items add constraint project_section_items_organization_id_order_item_id_fkey FOREIGN KEY (organization_id, order_item_id) REFERENCES order_items(organization_id, id) ON DELETE CASCADE;
alter table public.project_section_items add constraint project_section_items_organization_id_section_id_fkey FOREIGN KEY (organization_id, section_id) REFERENCES project_sections(organization_id, id) ON DELETE CASCADE;
alter table public.engineering_parameter_versions add constraint engineering_parameter_versions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
alter table public.factory_plan_confirmation_receipts add constraint factory_plan_confirmation_receipts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.molds add constraint molds_catalog_code_fkey FOREIGN KEY (catalog_code) REFERENCES mold_catalog(code);
alter table public.molds add constraint molds_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.mold_preparations add constraint mold_preparations_mold_id_fkey FOREIGN KEY (mold_id) REFERENCES molds(id) ON DELETE RESTRICT;
alter table public.mold_preparations add constraint mold_preparations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.works add constraint works_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT;
alter table public.works add constraint works_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.mold_piece_types add constraint mold_piece_types_mold_id_fkey FOREIGN KEY (mold_id) REFERENCES molds(id) ON DELETE CASCADE;
alter table public.mold_piece_types add constraint mold_piece_types_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.mold_piece_types add constraint mold_piece_types_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE CASCADE;
alter table public.resource_allocations add constraint resource_allocations_mold_id_fkey FOREIGN KEY (mold_id) REFERENCES molds(id) ON DELETE RESTRICT;
alter table public.resource_allocations add constraint resource_allocations_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE RESTRICT;
alter table public.resource_allocations add constraint resource_allocations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_label_print_events add constraint production_label_print_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
alter table public.production_label_print_events add constraint production_label_print_events_organization_id_production_o_fkey FOREIGN KEY (organization_id, production_order_id, version_number) REFERENCES production_label_versions(organization_id, production_order_id, version_number) ON DELETE CASCADE;
alter table public.factory_plan_revisions add constraint factory_plan_revisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_label_versions add constraint production_label_versions_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.production_label_versions add constraint production_label_versions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
alter table public.production_label_versions add constraint production_label_versions_production_order_id_fkey FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
alter table public.calendar_settings add constraint calendar_settings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.calendar_working_rules add constraint calendar_working_rules_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.calendar_exceptions add constraint calendar_exceptions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.calendar_days add constraint calendar_days_exception_id_fkey FOREIGN KEY (exception_id) REFERENCES calendar_exceptions(id) ON DELETE SET NULL;
alter table public.calendar_days add constraint calendar_days_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.piece_categories add constraint piece_categories_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.custom_field_definitions add constraint custom_field_definitions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.clients add constraint clients_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.order_items add constraint order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.order_items add constraint order_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.order_items add constraint order_items_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE RESTRICT;
alter table public.production_schedules add constraint production_schedules_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.production_schedules add constraint production_schedules_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
alter table public.production_schedules add constraint production_schedules_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_schedules add constraint production_schedules_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE RESTRICT;
alter table public.stock_movements add constraint stock_movements_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
alter table public.stock_movements add constraint stock_movements_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.stock_movements add constraint stock_movements_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE RESTRICT;
alter table public.stock_reservations add constraint stock_reservations_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.stock_reservations add constraint stock_reservations_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
alter table public.stock_reservations add constraint stock_reservations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.stock_reservations add constraint stock_reservations_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE RESTRICT;
alter table public.audit_logs add constraint audit_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.orders add constraint orders_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT;
alter table public.orders add constraint orders_engineering_parameter_version_fkey FOREIGN KEY (organization_id, engineering_parameter_version_id) REFERENCES engineering_parameter_versions(organization_id, id) ON DELETE RESTRICT;
alter table public.orders add constraint orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.orders add constraint orders_work_id_fkey FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE SET NULL;
alter table public.allocations add constraint allocations_mold_position_id_fkey FOREIGN KEY (mold_position_id) REFERENCES mold_positions(id) ON DELETE RESTRICT;
alter table public.allocations add constraint allocations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.allocations add constraint allocations_production_order_id_fkey FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
alter table public.delay_adjustments add constraint delay_adjustments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.delay_adjustments add constraint delay_adjustments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_labels add constraint production_labels_current_version_fk FOREIGN KEY (organization_id, production_order_id, version_number) REFERENCES production_label_versions(organization_id, production_order_id, version_number) ON DELETE RESTRICT;
alter table public.production_labels add constraint production_labels_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
alter table public.production_labels add constraint production_labels_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
alter table public.production_labels add constraint production_labels_production_order_id_fkey FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE RESTRICT;
alter table public.piece_types add constraint piece_types_category_id_fkey FOREIGN KEY (category_id) REFERENCES piece_categories(id) ON DELETE SET NULL;
alter table public.piece_types add constraint piece_types_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.production_orders add constraint production_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
alter table public.production_orders add constraint production_orders_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
alter table public.production_orders add constraint production_orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.mold_positions add constraint mold_positions_braco_catalog_code_fkey FOREIGN KEY (braco_catalog_code) REFERENCES mold_catalog(code) ON DELETE RESTRICT;
alter table public.mold_positions add constraint mold_positions_lateral_catalog_code_fkey FOREIGN KEY (lateral_catalog_code) REFERENCES mold_catalog(code) ON DELETE RESTRICT;
alter table public.mold_positions add constraint mold_positions_leito_catalog_code_fkey FOREIGN KEY (leito_catalog_code) REFERENCES mold_catalog(code) ON DELETE RESTRICT;
alter table public.mold_positions add constraint mold_positions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.withdrawn_unit_form_events add constraint withdrawn_unit_form_events_mold_position_id_fkey FOREIGN KEY (mold_position_id) REFERENCES mold_positions(id) ON DELETE RESTRICT;
alter table public.withdrawn_unit_form_events add constraint withdrawn_unit_form_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT;
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_braco_catalog_code_fkey FOREIGN KEY (braco_catalog_code) REFERENCES mold_catalog(code);
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_lateral_catalog_code_fkey FOREIGN KEY (lateral_catalog_code) REFERENCES mold_catalog(code);
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_leito_catalog_code_fkey FOREIGN KEY (leito_catalog_code) REFERENCES mold_catalog(code);
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_mold_position_id_fkey FOREIGN KEY (mold_position_id) REFERENCES mold_positions(id) ON DELETE CASCADE;
alter table public.mold_position_configuration_history add constraint mold_position_configuration_history_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.piece_type_molds add constraint piece_type_molds_catalog_code_fkey FOREIGN KEY (catalog_code) REFERENCES mold_catalog(code) ON DELETE RESTRICT;
alter table public.piece_type_molds add constraint piece_type_molds_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.piece_type_molds add constraint piece_type_molds_piece_type_id_fkey FOREIGN KEY (piece_type_id) REFERENCES piece_types(id) ON DELETE CASCADE;
create view public.piece_mold_combinations as  SELECT 'braco'::text AS piece_kind,
    'braco'::text AS configuration_kind,
    arm.code AS option_key,
    arm.code AS braco_catalog_code,
    NULL::text AS leito_catalog_code,
    NULL::text AS lateral_catalog_code,
    (('BRAÇO '::text || arm.measure_label) || ' cm'::text) AS label,
    (arm.sort_order)::integer AS sort_order
   FROM mold_catalog arm
  WHERE (arm.mold_type = 'BRACO'::text)
UNION ALL
 SELECT kinds.piece_kind,
    'pilar_viga'::text AS configuration_kind,
    ((bed.code || '|'::text) || side.code) AS option_key,
    NULL::text AS braco_catalog_code,
    bed.code AS leito_catalog_code,
    side.code AS lateral_catalog_code,
    (((('LEITO '::text || bed.measure_label) || ' cm × LATERAL '::text) || side.measure_label) || ' cm'::text) AS label,
    ((bed.sort_order * 100) + side.sort_order) AS sort_order
   FROM ((( VALUES ('pilar'::text), ('viga'::text)) kinds(piece_kind)
     CROSS JOIN mold_catalog bed)
     CROSS JOIN mold_catalog side)
  WHERE ((bed.mold_type = 'LEITO'::text) AND (side.mold_type = 'LATERAL'::text));;
create view public.v_piece_inventory as  SELECT pt.organization_id,
    pt.id AS piece_type_id,
    pt.code,
    pt.name,
    pc.name AS category,
    pt.stock_minimum_quantity,
    COALESCE(sb.stock_quantity, 0) AS stock_quantity,
    COALESCE(sr.reserved_quantity, 0) AS reserved_quantity,
    GREATEST((COALESCE(sb.stock_quantity, 0) - COALESCE(sr.reserved_quantity, 0)), 0) AS available_stock_quantity,
    (COALESCE(prod.quantity_in_production, (0)::bigint))::integer AS quantity_in_production,
    (GREATEST((COALESCE(sb.stock_quantity, 0) - COALESCE(sr.reserved_quantity, 0)), 0) < pt.stock_minimum_quantity) AS is_below_minimum
   FROM ((((piece_types pt
     LEFT JOIN piece_categories pc ON ((pc.id = pt.category_id)))
     LEFT JOIN v_stock_balances sb ON (((sb.organization_id = pt.organization_id) AND (sb.piece_type_id = pt.id))))
     LEFT JOIN v_stock_reservations sr ON (((sr.organization_id = pt.organization_id) AND (sr.piece_type_id = pt.id))))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(GREATEST((ps.planned_quantity - ps.actual_quantity), 0)), (0)::bigint) AS quantity_in_production
           FROM production_schedules ps
          WHERE ((ps.organization_id = pt.organization_id) AND (ps.piece_type_id = pt.id) AND (ps.status = ANY (ARRAY['planned'::production_schedule_status, 'in_progress'::production_schedule_status])))) prod ON (true))
  WHERE (pt.is_active = true);;
create view public.v_capacity_daily as  SELECT cd.organization_id,
    cd.date,
    cd.is_working,
    cd.capacity_minutes,
    (COALESCE(sum(ps.planned_minutes) FILTER (WHERE (ps.status <> 'cancelled'::production_schedule_status)), (0)::bigint))::integer AS planned_minutes,
    (COALESCE(sum(ps.actual_quantity), (0)::bigint))::integer AS actual_quantity,
        CASE
            WHEN (cd.capacity_minutes > 0) THEN round((((COALESCE(sum(ps.planned_minutes) FILTER (WHERE (ps.status <> 'cancelled'::production_schedule_status)), (0)::bigint))::numeric / (cd.capacity_minutes)::numeric) * (100)::numeric), 2)
            ELSE (0)::numeric
        END AS occupancy_percent
   FROM (calendar_days cd
     LEFT JOIN production_schedules ps ON (((ps.organization_id = cd.organization_id) AND (ps.work_date = cd.date))))
  GROUP BY cd.organization_id, cd.date, cd.is_working, cd.capacity_minutes;;
create view public.v_order_progress as  SELECT o.organization_id,
    o.id AS order_id,
    o.order_number,
    o.client_id,
    o.start_date,
    o.requested_due_date,
    plan.planned_end_date,
    o.status,
    (COALESCE(items.requested_quantity, (0)::bigint))::integer AS requested_quantity,
    (COALESCE(schedule.planned_quantity, (0)::bigint))::integer AS planned_quantity,
    (COALESCE(schedule.actual_quantity, (0)::bigint))::integer AS actual_quantity,
        CASE
            WHEN (COALESCE(items.requested_quantity, (0)::bigint) = 0) THEN (0)::numeric
            ELSE round((((COALESCE(schedule.actual_quantity, (0)::bigint))::numeric / (items.requested_quantity)::numeric) * (100)::numeric), 2)
        END AS completion_percent,
    plan.forecast_end_date
   FROM (((orders o
     LEFT JOIN LATERAL ( SELECT max(po.planned_end_date) AS planned_end_date,
            max(po.forecast_end_date) AS forecast_end_date
           FROM production_orders po
          WHERE ((po.organization_id = o.organization_id) AND (po.order_id = o.id) AND (po.status <> 'cancelled'::text))) plan ON (true))
     LEFT JOIN LATERAL ( SELECT sum(oi.quantity) AS requested_quantity
           FROM order_items oi
          WHERE ((oi.organization_id = o.organization_id) AND (oi.order_id = o.id))) items ON (true))
     LEFT JOIN LATERAL ( SELECT sum(ps.planned_quantity) FILTER (WHERE (ps.status <> 'cancelled'::production_schedule_status)) AS planned_quantity,
            sum(ps.actual_quantity) AS actual_quantity
           FROM production_schedules ps
          WHERE ((ps.organization_id = o.organization_id) AND (ps.order_id = o.id))) schedule ON (true))
  WHERE (o.is_active = true);;
create view public.v_stock_balances as  SELECT pt.organization_id,
    pt.id AS piece_type_id,
    (pt.initial_stock_quantity + (COALESCE(sum(
        CASE
            WHEN (sm.movement_type = ANY (ARRAY['entrada'::stock_movement_type, 'producao'::stock_movement_type, 'ajuste'::stock_movement_type])) THEN sm.quantity
            WHEN (sm.movement_type = 'saida'::stock_movement_type) THEN (- sm.quantity)
            ELSE 0
        END), (0)::bigint))::integer) AS stock_quantity
   FROM (piece_types pt
     LEFT JOIN stock_movements sm ON (((sm.organization_id = pt.organization_id) AND (sm.piece_type_id = pt.id))))
  GROUP BY pt.organization_id, pt.id, pt.initial_stock_quantity;;
create view public.v_stock_reservations as  SELECT organization_id,
    piece_type_id,
    (COALESCE(sum(quantity) FILTER (WHERE (status = 'reserved'::stock_reservation_status)), (0)::bigint))::integer AS reserved_quantity
   FROM stock_reservations
  GROUP BY organization_id, piece_type_id;;

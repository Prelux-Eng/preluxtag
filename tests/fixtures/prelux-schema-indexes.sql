CREATE UNIQUE INDEX idx_works_number ON public.works USING btree (organization_id, work_number) WHERE ((work_number IS NOT NULL) AND (work_number <> ''::text));
CREATE UNIQUE INDEX orders_org_random_number_uidx ON public.orders USING btree (organization_id, upper(order_number)) WHERE (order_number ~* '^PED-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$'::text);
CREATE UNIQUE INDEX production_orders_item_sequence_active_idx ON public.production_orders USING btree (order_item_id, unit_sequence) WHERE (status <> 'cancelled'::text);
CREATE UNIQUE INDEX orders_org_id_id_uidx ON public.orders USING btree (organization_id, id);
CREATE UNIQUE INDEX production_orders_org_id_id_uidx ON public.production_orders USING btree (organization_id, id);
CREATE UNIQUE INDEX order_items_org_id_id_uidx ON public.order_items USING btree (organization_id, id);
CREATE UNIQUE INDEX allocations_one_active_unit_idx ON public.allocations USING btree (production_order_id) WHERE (status = ANY (ARRAY['planned'::text, 'in_progress'::text]));
CREATE UNIQUE INDEX orders_org_ped_number_uidx ON public.orders USING btree (organization_id, upper(order_number)) WHERE (order_number ~* '^PED-[0-9]+$'::text);

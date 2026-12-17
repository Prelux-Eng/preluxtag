import test from "node:test";
import assert from "node:assert/strict";
import { persistEstimatedDueDates } from "../supabase/functions/_shared/factory-plan-service.js";
import { workForecasts } from "../supabase/functions/_shared/order-deadlines.js";
import { createOrderHeader } from "../supabase/functions/_shared/registration-service.js";

test("previsão completa ou parcial não altera prazos solicitados de pedidos e obras", async () => {
  const orders = [
    { id: "A", organization_id: "org", requested_due_date: "2026-02-01", forecast_end_date: null },
    { id: "B", organization_id: "org", requested_due_date: null, forecast_end_date: "2026-02-15" },
  ];
  const writes = [];
  const db = { from(table) {
    assert.equal(table, "orders", "A sincronização não deve escrever na obra");
    const filters = [];
    let update = null;
    return {
      select() { return this; },
      eq(column, value) { filters.push((row) => row[column] === value); return this; },
      in(column, values) { filters.push((row) => values.includes(row[column])); return this; },
      update(values) { update = values; writes.push(values); return this; },
      then(resolve, reject) {
        const rows = orders.filter((row) => filters.every((filter) => filter(row)));
        if (update) rows.forEach((row) => Object.assign(row, update));
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      },
    };
  } };
  await persistEstimatedDueDates({ db, organizationId: "org", scenario: { orders: [
    { orderId: "A", totalRequestedQuantity: 1, totalPlannedQuantity: 1, plannedEndDate: "2026-02-05", forecastEndDate: "2026-02-07" },
    { orderId: "B", totalRequestedQuantity: 2, totalPlannedQuantity: 1, plannedEndDate: "2026-02-05" },
  ] } });
  assert.deepEqual(writes, [{ forecast_end_date: "2026-02-07" }, { forecast_end_date: null }]);
  assert.equal(orders[0].requested_due_date, "2026-02-01");
  assert.equal(orders[1].requested_due_date, null);
});

test("bootstrap agrega previsão da obra pelos pedidos ativos sem confundir prazo solicitado", () => {
  const work = { id: "w", requested_due_date: "2026-02-01" };
  const order = (id, forecast, extra = {}) => ({ id, work_id: "w", forecast_end_date: forecast, status: "aprovado", ...extra });
  const result = workForecasts([work], [order("A", "2026-02-05"), order("B", "2026-02-10"), order("C", "2027-01-01", { status: "cancelado" }), order("D", "2027-01-01", { is_active: false })]);
  assert.equal(result[0].forecast_end_date, "2026-02-10");
  assert.equal(result[0].requested_due_date, "2026-02-01");
  assert.equal(work.forecast_end_date, undefined);
  assert.equal(workForecasts([work], [order("A", null)])[0].forecast_end_date, null);
  assert.equal(workForecasts([work], [])[0].forecast_end_date, null);
  // Orçamento pendente sem previsão não apaga a previsão dos pedidos firmes da obra.
  assert.equal(workForecasts([work], [order("A", "2026-02-05"), order("Q", null, { status: "orcamento" })])[0].forecast_end_date, "2026-02-05");
});

test("cadastro inicial preserva prazo da obra existente e aceita prazo opcional do pedido", async () => {
  let record;
  const db = {
    from(table) {
      assert.ok(["works", "clients"].includes(table), "Não deve limpar prazos de outros pedidos");
      return { select() { return this; }, eq() { return this; }, async maybeSingle() {
        return { data: table === "works" ? { id: "w", work_number: "000001", name: "Obra", client_id: "c", start_date: "2026-01-05", requested_due_date: "2026-03-01" } : { name: "Cliente" }, error: null };
      } };
    },
    async rpc(name, args) { assert.equal(name, "create_order_header"); record = args.p_registration; return { data: { orderId: "A" }, error: null }; },
  };
  await createOrderHeader(db, "org", { workId: "w", requestedDueDate: "2026-02-20" });
  assert.equal(record.requestedDueDate, "2026-02-20");
  assert.equal(record.work.requestedDueDate, "2026-03-01");
  await createOrderHeader(db, "org", { workId: "w" });
  assert.equal(record.requestedDueDate, null);
  assert.equal(record.work.requestedDueDate, "2026-03-01");
});

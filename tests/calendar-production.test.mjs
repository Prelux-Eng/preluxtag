import test from "node:test";
import assert from "node:assert/strict";
import { planningOrdersWithItems, readByIdChunks, readCalendarProductionUnits, unitCureDates } from "../supabase/functions/_shared/calendar-production.js";

function database(responses) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, filters: [] };
      calls.push(call);
      const query = {};
      for (const method of ["select", "eq", "in", "lte", "gte", "lt", "neq", "order", "limit", "range"]) {
        query[method] = (...args) => { call.filters.push([method, ...args]); return query; };
      }
      const result = responses.shift();
      query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
      return query;
    },
  };
}

test("calendário inclui preparação que cruza o mês sem duplicar unidades", async () => {
  const cast = { id: "u1", planned_cast_date: "2026-01-12" };
  const preparing = { id: "u2", planned_cast_date: "2026-02-02" };
  const db = database([
    { data: [cast] },
    { data: [{ production_order_id: "u1" }, { production_order_id: "u2" }, { production_order_id: "u2" }] },
    { data: [preparing] },
  ]);
  const result = await readCalendarProductionUnits(db, "org", "2026-01-01", "2026-01-31");
  assert.deepEqual(result.data, [cast, preparing]);
  assert.deepEqual(db.calls.map((call) => call.table), ["production_orders", "production_order_steps", "production_orders"]);
  assert.ok(db.calls.every((call) => call.filters.some(([method, column, value]) => method === "eq" && column === "organization_id" && value === "org")));
  assert.deepEqual(db.calls[1].filters.find(([method]) => method === "lt"), ["lt", "planned_start_at", "2026-02-01T03:00:00.000Z"]);
  assert.deepEqual(db.calls[2].filters.find(([method, column]) => method === "in" && column === "id"), ["in", "id", ["u2"]]);
});

test("limites da consulta de preparação seguem o fuso da unidade", async () => {
  const db = database([{ data: [] }, { data: [] }]);
  await readCalendarProductionUnits(db, "org", "2026-03-01", "2026-03-31", "America/New_York");
  assert.deepEqual(db.calls[1].filters.find(([method]) => method === "lt"), ["lt", "planned_start_at", "2026-04-01T04:00:00.000Z"]);
  assert.deepEqual(db.calls[1].filters.find(([method]) => method === "gte"), ["gte", "planned_end_at", "2026-03-01T05:00:00.000Z"]);
});

test("calendário propaga falha de leitura em vez de esconder preparações", async () => {
  const error = new Error("Falha de leitura");
  const db = database([{ data: [] }, { error }]);
  await assert.rejects(readCalendarProductionUnits(db, "org", "2026-01-01", "2026-01-31"), error);
});

test("leitura por ids divide em lotes e pagina além de 1000 linhas", async () => {
  const calls = [];
  const ids = Array.from({ length: 250 }, (_, index) => `id-${index}`);
  const rows = await readByIdChunks([...ids, ids[0], null], (slice) => ({
    async range(from, to) {
      calls.push({ size: slice.length, from, to });
      // O primeiro lote simula 1500 linhas: precisa de uma segunda página.
      const total = slice[0] === "id-0" ? 1500 : slice.length;
      const count = Math.max(0, Math.min(to + 1, total) - from);
      return { data: Array.from({ length: count }, (_, index) => ({ n: from + index })), error: null };
    },
  }));
  assert.deepEqual(calls.map((call) => call.size), [100, 100, 100, 50]);
  assert.deepEqual(calls.slice(0, 2).map((call) => call.from), [0, 1000]);
  assert.equal(rows.length, 1500 + 100 + 50);
  assert.deepEqual(await readByIdChunks([], () => assert.fail("não deve consultar sem ids")), []);
});

test("pedidos do Planejamento chegam com itens, nome da peça e obra", () => {
  const orders = [{ id: "A", work_id: "w", client_id: "c" }, { id: "B", work_id: "x", client_id: null }];
  const items = [
    { id: "i2", order_id: "A", piece_type_id: "p", quantity: 3, sequence: 2 },
    { id: "i1", order_id: "A", piece_type_id: "sem-cadastro", quantity: 2, sequence: 1 },
  ];
  const pieces = new Map([["p", { id: "p", code: "PIL-01", name: "Pilar", piece_kind: "pilar", dimension_x_cm: 30, dimension_y_cm: 500, dimension_z_cm: 30 }]]);
  const [a, b] = planningOrdersWithItems(orders, items, pieces, new Map([["w", "Obra W"]]), new Map([["c", "Cliente C"]]));
  assert.deepEqual(a.items.map((item) => item.id), ["i1", "i2"]);
  assert.equal(a.items.reduce((sum, item) => sum + item.quantity, 0), 5);
  assert.equal(a.items[1].piece_code, "PIL-01");
  assert.notEqual(a.items[1].piece_name, "Peça");
  assert.equal(a.items[0].piece_name, "Peça");
  assert.equal(a.work_name, "Obra W");
  assert.equal(a.client_name, "Cliente C");
  assert.deepEqual(b.items, []);
  assert.equal(b.work_name, "");
});

test("cura usa a concretagem planejada e preserva datas gravadas sem concretagem", () => {
  assert.deepEqual(unitCureDates({ planned_cast_date: "2026-03-02", curing_days: 3 }), {
    planned_cure_start_date: "2026-03-03", planned_cure_end_date: "2026-03-05",
  });
  assert.deepEqual(unitCureDates({ planned_cast_date: null, curing_days: 3, planned_cure_start_date: "2026-03-03", planned_cure_end_date: "2026-03-05" }), {
    planned_cure_start_date: "2026-03-03", planned_cure_end_date: "2026-03-05",
  });
  assert.deepEqual(unitCureDates({ planned_cast_date: null }), { planned_cure_start_date: null, planned_cure_end_date: null });
  assert.deepEqual(unitCureDates({ planned_cast_date: "2026-03-02", curing_days: null, planned_cure_start_date: "2026-03-03", planned_cure_end_date: "2026-03-09" }), {
    planned_cure_start_date: "2026-03-03", planned_cure_end_date: "2026-03-09",
  });
});

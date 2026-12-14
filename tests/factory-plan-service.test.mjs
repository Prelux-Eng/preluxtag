import assert from "node:assert/strict";
import test from "node:test";

import {
  confirmationRequestFingerprint,
  confirmFactoryPlan,
} from "../supabase/functions/_shared/factory-plan-service.js";

const key = "b77a47c5-379b-44ae-89cb-5823ae3f8921";

function receiptDatabase(receipt) {
  let tableName = null;
  const filters = [];
  return {
    get tableName() { return tableName; },
    from(name) {
      tableName = name;
      return {
        select() { return this; },
        eq(column, value) { filters.push([column, value]); return this; },
        async maybeSingle() {
          if (!receipt) return { data: null, error: null };
          const matches = filters.every(([column, value]) => receipt[column] === value);
          return { data: matches ? receipt : null, error: null };
        },
      };
    },
    rpc() { throw new Error("Um recibo válido deve ser devolvido antes de simular ou gravar."); },
  };
}

test("a impressão digital da confirmação independe da ordem de seleção", () => {
  assert.equal(
    confirmationRequestFingerprint(["pedido-b", "pedido-a"]),
    confirmationRequestFingerprint(["pedido-a", "pedido-b"]),
  );
  assert.notEqual(
    confirmationRequestFingerprint(["pedido-a"]),
    confirmationRequestFingerprint(["pedido-b"]),
  );
});

test("repetir uma confirmação concluída devolve o recibo sem simular ou gravar de novo", async () => {
  const orderIds = ["pedido-a"];
  const response = {
    scenario: { orderCount: 1 },
    result: { scheduledUnitCount: 3, waitingUnitCount: 0 },
    replayed: false,
  };
  const db = receiptDatabase({
    organization_id: "org-1",
    idempotency_key: key,
    request_fingerprint: confirmationRequestFingerprint(orderIds),
    response,
  });

  const result = await confirmFactoryPlan({
    db,
    organizationId: "org-1",
    orderIds,
    idempotencyKey: key,
  });

  assert.equal(db.tableName, "factory_plan_confirmation_receipts");
  assert.deepEqual(result, { ...response, replayed: true });
});

test("uma chave repetida com outra lista de pedidos entra em conflito", async () => {
  const db = receiptDatabase({
    organization_id: "org-1",
    idempotency_key: key,
    request_fingerprint: confirmationRequestFingerprint(["pedido-original"]),
    response: { scenario: {}, result: {} },
  });

  await assert.rejects(
    confirmFactoryPlan({ db, organizationId: "org-1", orderIds: ["pedido-outro"], idempotencyKey: key }),
    (error) => error.status === 409 && /outra solicitação/.test(error.message),
  );
});

test("confirmação sem chave UUID é recusada antes de acessar o banco", async () => {
  let databaseRead = false;
  const db = { from() { databaseRead = true; throw new Error("Leitura inesperada"); } };
  assert.throws(
    () => confirmFactoryPlan({ db, organizationId: "org-1", orderIds: [], idempotencyKey: "inválida" }),
    (error) => error.status === 400 && /chave UUID/.test(error.message),
  );
  assert.equal(databaseRead, false);
});

test("replay de confirmação já gravada não consulta nem altera pedidos ou obras", async () => {
  const orderIds = ["pedido-a"];
  const tablesRead = [];
  const response = {
    scenario: { orderCount: 1, orders: [{ orderId: "pedido-a", totalRequestedQuantity: 1, totalPlannedQuantity: 1, plannedEndDate: "2026-12-28" }] },
    result: { scheduledUnitCount: 1, waitingUnitCount: 0 },
    replayed: false,
  };
  const receipt = {
    organization_id: "org-1",
    idempotency_key: key,
    request_fingerprint: confirmationRequestFingerprint(orderIds),
    response,
  };
  const db = {
    from(name) {
      tablesRead.push(name);
      if (name !== "factory_plan_confirmation_receipts") {
        throw new Error(`Replay não deve acessar a tabela ${name}`);
      }
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: receipt, error: null }; },
      };
    },
    rpc() { throw new Error("RPC não deve ser chamada em replay."); },
  };

  const result = await confirmFactoryPlan({ db, organizationId: "org-1", orderIds, idempotencyKey: key });
  assert.deepEqual(tablesRead, ["factory_plan_confirmation_receipts"]);
  assert.equal(result.replayed, true);
});

test("chamada concorrente com a mesma chave recupera o recibo salvo em vez de devolver 409", async () => {
  const orderIds = ["pedido-a"];
  const savedResponse = {
    scenario: { orderCount: 1, orders: [] },
    result: { scheduledUnitCount: 2, waitingUnitCount: 0 },
    replayed: false,
  };
  let receiptReads = 0;
  function chain(result) {
    const query = {
      select() { return query; },
      eq() { return query; },
      neq() { return query; },
      in() { return query; },
      gte() { return query; },
      lte() { return query; },
      order() { return query; },
      limit() { return query; },
      maybeSingle() { return Promise.resolve(result); },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    };
    return query;
  }
  const db = {
    from(name) {
      if (name === "factory_plan_confirmation_receipts") {
        const query = chain(null);
        query.maybeSingle = async () => {
          receiptReads += 1;
          // 1ª leitura antes da simulação: ainda não comitou; 2ª leitura após 409: já comitou.
          if (receiptReads === 1) return { data: null, error: null };
          return {
            data: {
              organization_id: "org-1",
              idempotency_key: key,
              request_fingerprint: confirmationRequestFingerprint(orderIds),
              response: savedResponse,
            },
            error: null,
          };
        };
        return query;
      }
      if (name === "factory_plan_revisions") return chain({ data: { revision: 10 }, error: null });
      if (name === "orders") {
        // Simula pedido que já mudou para 'aprovado' na outra chamada concorrente (dispara 409 em commitScenario)
        return chain({
          data: [{
            id: "pedido-a",
            order_number: "1",
            status: "aprovado",
            is_active: true,
            start_date: "2026-12-14",
            engineering_parameter_version_id: "ver-1",
          }],
          error: null,
        });
      }
      if (name === "production_orders") {
        // Pedido já tem unidade em produção -> simulateProductionOrders lança 409 antes da RPC.
        return chain({
          data: [{ id: "u-1", order_id: "pedido-a", status: "in_progress" }],
          error: null,
        });
      }
      if (name === "calendar_settings") return chain({ data: { default_daily_capacity_minutes: 480 }, error: null });
      if (name === "organizations") return chain({ data: { time_zone: "America/Sao_Paulo" }, error: null });
      return chain({ data: [], error: null });
    },
    rpc() { throw new Error("RPC não deve ser chamada quando o recibo concorrente já existe."); },
  };

  const result = await confirmFactoryPlan({ db, organizationId: "org-1", orderIds, idempotencyKey: key });
  assert.equal(receiptReads, 2);
  assert.equal(result.replayed, true);
  assert.deepEqual(result.result, savedResponse.result);
});

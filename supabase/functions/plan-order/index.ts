/*
 * Simula datas e etapas de um pedido sem confirmar sua programação.
 * A mesma fila compartilhada é usada depois pela função de confirmação.
 */
import { getServerConfig } from "../_shared/env.js";
import { ensurePost, handleError, json, readJson } from "../_shared/http.js";
import { simulateProductionOrders, FactorySimulationError } from "../_shared/factory-simulation-service.js";
import { createAdminClient } from "../_shared/supabaseClient.js";

async function handler(request: Request) {
  try {
    const method = ensurePost(request);
    if (method === "options") return json({ ok: true });

    const config = getServerConfig();
    const input = await readJson(request);
    const scenario = await simulateProductionOrders({
      db: createAdminClient(config),
      organizationId: config.organizationId,
      input: {
        orderId: input.orderId,
        startDate: input.startDate,
        requestedDueDate: input.requestedDueDate,
      },
    });

    const queueWarnings = scenario.orders.flatMap((plan) =>
      plan.feasible || plan.orderId === input.orderId
        ? []
        : [{ orderId: plan.orderId, orderNumber: plan.orderNumber, conflicts: plan.conflicts }]
    ).slice(0, 20);
    const plan = scenario.orders.find((order) => order.orderId === input.orderId);
    return json({ ok: true, plan: plan ? { ...plan, dueDate: plan.requestedDueDate } : null, queue: scenario.orders, queueWarnings });
  } catch (error) {
    if (error instanceof FactorySimulationError && error.status < 500) {
      return json({ error: error.message }, error.status);
    }
    return handleError(error);
  }
}

Deno.serve(handler);

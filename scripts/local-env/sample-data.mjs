/*
 * Dados de exemplo do ambiente local, criados pelas mesmas ações que a tela
 * usa (operations-admin). Todos os nomes deixam claro que são fictícios.
 */

const BUDGET_WARNING = /^Orçamento salvo sem reserva/;

/** Cria uma obra, duas peças avulsas e um pedido em orçamento com pilar e viga. */
export async function createSampleData(invoke, { today }) {
  const warnings = [];
  const collect = (label, planning) => {
    const warning = planning?.warning;
    if (warning && !BUDGET_WARNING.test(warning)) warnings.push(`${label}: ${warning}`);
  };

  const { work } = await invoke("operations-admin", {
    action: "save_work",
    name: "Obra de teste",
    clientName: "Cliente de teste",
    address: "Rua Fictícia, 100",
    responsibleName: "Responsável de teste",
    startDate: today,
    status: "ativa",
    observations: "Criada pelo ambiente de teste local.",
  });

  const arm = await invoke("operations-admin", {
    action: "save_piece_type", pieceKind: "braco", dimensionXcm: 25, dimensionYcm: 80, dimensionZcm: 35,
    observations: "Peça de exemplo do ambiente de teste local.",
  });
  collect("braço", arm.planning);
  const plate = await invoke("operations-admin", {
    action: "save_plate_type", dimensionXcm: 100, dimensionYcm: 200, dimensionZcm: 10,
    observations: "Placa de exemplo do ambiente de teste local.",
  });
  collect("placa", plate.planning);

  const { order } = await invoke("operations-admin", {
    action: "create_order_header",
    workId: work.id,
    orderObservations: "Pedido de exemplo do ambiente de teste local.",
  });
  const orderId = order.orderId ?? order.id;
  const items = [
    { pieceKind: "pilar", quantity: 4, dimensionXcm: 30, dimensionYcm: 300, dimensionZcm: 30 },
    { pieceKind: "viga", quantity: 2, dimensionXcm: 20, dimensionYcm: 600, dimensionZcm: 40 },
  ];
  for (const item of items) {
    const result = await invoke("operations-admin", { action: "add_order_piece_item", orderId, ...item });
    collect(`item ${item.pieceKind}`, result.planning);
  }

  return {
    workId: work.id,
    orderId,
    orderNumber: order.orderNumber ?? order.order_number ?? null,
    createdOn: today,
    warnings,
  };
}

/*
 * Verificação de ponta a ponta do ambiente de teste local (npm run local:check).
 *
 * Sobe o ambiente com um banco em memória e percorre, por HTTP e com os mesmos
 * cabeçalhos do navegador, o fluxo completo: cadastros, calendário, simulação,
 * confirmação, produção, etiquetas, correção, retirada e exclusão. Também
 * confere o isolamento da produção e a persistência em disco.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { request as httpRequest } from "node:http";
import { randomUUID } from "node:crypto";
import { checkRequirements } from "./preflight.mjs";
// As mesmas regras do quadro Produzir escolhem a próxima etapa e a etapa a desfazer.
import { nextProductionStep, productionReversal } from "../../dist/js/domain/production-progress.js";

const requirementProblems = checkRequirements();
if (requirementProblems.length) {
  console.error(`Não foi possível verificar o ambiente local: ${requirementProblems.join(" ")}`);
  process.exit(1);
}
const { LOCAL_ANON_KEY, startLocalEnvironment } = await import("./environment.mjs");

const logs = [];
const log = (message) => logs.push(message);
const pass = (message) => console.log(`PASS: ${message}`);

const addDays = (date, days) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const nextWeekday = (date) => {
  let value = date;
  do value = addDays(value, 1); while ([0, 6].includes(new Date(`${value}T00:00:00Z`).getUTCDay()));
  return value;
};

function rawRequest(url, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

async function checkEnvironment(env) {
  const call = async (name, payload, { origin = env.url, auth = true, status = 200 } = {}) => {
    const response = await fetch(`${env.url}/functions/v1/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        ...(auth ? { Authorization: `Bearer ${LOCAL_ANON_KEY}`, apikey: LOCAL_ANON_KEY } : {}),
      },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => null);
    assert.equal(response.status, status, `${name} ${payload?.action || ""}: HTTP ${response.status} ${JSON.stringify(body)}`);
    return body;
  };
  const operations = (action, input = {}) => call("operations-admin", { action, ...input });
  const calendar = (action, input = {}) => call("calendar-admin", { action, ...input });
  const bootstrap = () => operations("bootstrap");
  const noPlanningFailure = (label, planning) => {
    const warning = String(planning?.warning || "");
    assert.ok(!/não pôde|nao pode|pendente/i.test(warning), `${label}: aviso de planejamento inesperado: ${warning}`);
  };

  // 1. Isolamento: a página servida não conhece a produção e não consegue chamá-la.
  const page = await fetch(`${env.url}/`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") || "", /connect-src 'self'/);
  assert.match(html, /supabaseUrl: window\.location\.origin/);
  assert.ok(html.includes(LOCAL_ANON_KEY));
  assert.ok(!/supabase\.co/i.test(html), "index.html ainda contém o endereço do Supabase publicado");
  assert.match(html, /Ambiente de teste local/);
  const manifest = await (await fetch(`${env.url}/manifest.webmanifest?v=4`)).json();
  assert.match(manifest.name, /teste local/);
  assert.equal((await fetch(`${env.url}/sw.js?v=58`)).status, 200);
  assert.equal(await rawRequest(`${env.url}/%2e%2e/package.json`), 404);
  assert.equal(await rawRequest(`${env.url}/..%2fpackage.json`), 403);
  assert.equal(await rawRequest(`${env.url}/`, { headers: { Host: "evil.example" } }), 421);
  await call("health", {}, { auth: false, status: 401 });
  await call("health", {}, { origin: "http://evil.example", status: 403 });
  await call("funcao-inexistente", {}, { status: 404 });
  assert.equal((await call("health", {})).ok, true);
  pass("página sem endereço de produção, CSP connect-src 'self', chave local obrigatória e origens externas recusadas.");

  // 2. Dados de exemplo criados pelas ações da tela.
  let data = await bootstrap();
  const sampleOrder = data.orders.find((order) => order.status === "orcamento");
  assert.ok(sampleOrder, "pedido de exemplo em orçamento");
  assert.equal(data.works.length, 1);
  assert.ok(data.pieceTypes.length >= 4);
  assert.equal(data.calculationConstants.length, 4);
  assert.equal(data.moldCatalog.length, 15);
  pass(`bootstrap com obra, ${data.pieceTypes.length} peças e o pedido ${sampleOrder.order_number} em orçamento.`);

  // 3. Calendário.
  const settings = await calendar("get_settings");
  assert.equal(settings.settings.default_capacity_minutes, 480);
  assert.equal(settings.rules.length, 7);
  const savedSettings = await calendar("save_settings", {
    defaultCapacityMinutes: 480,
    rules: settings.rules.map((rule) => ({ weekday: rule.weekday, isWorking: rule.is_working, capacityMinutes: rule.capacity_minutes || 480 })),
  });
  assert.equal(savedSettings.rules.length, 7);
  const rangeEnd = addDays(today, 120);
  assert.equal((await call("rebuild-calendar", { startDate: today, endDate: rangeEnd })).ok, true);
  const days = await calendar("get", { startDate: today, endDate: rangeEnd });
  assert.equal(days.days.length, 121);
  const holiday = nextWeekday(addDays(today, 20));
  const activity = await calendar("save_activity", { name: "Feriado de teste", kind: "feriado", startDate: holiday, endDate: holiday });
  assert.equal(activity.saved.kind, "feriado");
  assert.equal(activity.days.find((day) => day.date === holiday)?.is_working, false);
  const removed = await calendar("delete_activity", { id: activity.saved.id });
  assert.equal(removed.deletedId, activity.saved.id);
  assert.equal(removed.days.find((day) => day.date === holiday)?.is_working, true);
  const planningData = await calendar("planning_data", { startDate: today, endDate: rangeEnd });
  assert.equal(planningData.ok, true);
  assert.equal((await calendar("planning_periods", { orderIds: [sampleOrder.id] })).ok, true);
  pass("calendário: configurações, reconstrução de 121 dias, feriado criado e removido, dados do Planejamento.");

  // 4. Simulação e confirmação idempotente da fila.
  const simulation = await call("simulate-production", { orderIds: [sampleOrder.id] });
  const simulated = simulation.scenario.orders.find((order) => order.orderId === sampleOrder.id);
  assert.equal(simulated.totalRequestedQuantity, 6);
  assert.equal(simulated.totalPlannedQuantity, 6);
  const idempotencyKey = randomUUID();
  const confirmation = await call("confirm-production-plan", { confirmScenario: true, orderIds: [sampleOrder.id], idempotencyKey });
  assert.equal(confirmation.ok, true);
  const replay = await call("confirm-production-plan", { confirmScenario: true, orderIds: [sampleOrder.id], idempotencyKey });
  assert.equal(replay.replayed, true);
  data = await bootstrap();
  assert.equal(data.orders.find((order) => order.id === sampleOrder.id).status, "aprovado");
  assert.equal(data.productionUnits.filter((unit) => unit.order_id === sampleOrder.id).length, 6);
  pass("simulação de 6 unidades, confirmação gravada e repetição da mesma chave devolvida como recibo.");

  // 4b. A etiqueta nasce na aprovação e já pode ser impressa antes da produção.
  const approvedLabels = data.productionLabels.filter((label) => label.order_id === sampleOrder.id);
  assert.equal(approvedLabels.length, 6);
  assert.ok(approvedLabels.every((label) => label.unit_status === "planned" && label.version_number === 1));
  const earlyPrint = await operations("record_production_label_prints", {
    idempotencyKey: randomUUID(),
    printedBy: "Operador de teste",
    labels: [{ productionOrderId: approvedLabels[0].production_order_id, versionNumber: approvedLabels[0].version_number }],
  });
  assert.ok(earlyPrint.printRequest);
  pass("pedido aprovado com 6 etiquetas na versão 1; impressão registrada antes de a produção começar.");

  // Concluir uma etapa fora de ordem é recusado pelo banco (23514 → HTTP 422 com a mensagem da regra).
  const outOfOrder = data.productionUnits.find((unit) => unit.order_id === sampleOrder.id)
    .steps.find((step) => step.step_kind === "acabamento");
  const refused = await call("operations-admin", { action: "complete_production_step", stepId: outOfOrder.id }, { status: 422 });
  assert.match(refused.error, /Conclua/);
  const missingResponsible = await call("operations-admin", {
    action: "reopen_production_step", stepId: outOfOrder.id, expectedEndAt: new Date().toISOString(), reason: "Teste", responsible: " ",
  }, { status: 400 });
  assert.match(missingResponsible.error, /respons/i);
  pass(`regras do banco chegam como na produção: "${refused.error}" (HTTP 422).`);

  // 5. Produção: conclui as etapas como o quadro Produzir, até o pedido virar Concluído.
  // Uma peça à espera da preparação compartilhada devolve a preparação do grupo.
  const completeOrder = async (orderId) => {
    for (let guard = 0; guard < 200; guard += 1) {
      const snapshot = await bootstrap();
      const order = snapshot.orders.find((entry) => entry.id === orderId);
      if (order.status === "concluido") return snapshot;
      const pending = snapshot.productionUnits
        .filter((unit) => unit.order_id === orderId)
        .map((unit) => nextProductionStep(unit, snapshot.productionUnits))
        .filter(Boolean);
      assert.ok(pending.length, "pedido sem etapa pendente e ainda não concluído");
      await operations("complete_production_step", { stepId: pending[0].id });
    }
    throw new Error("Etapas demais para concluir o pedido.");
  };
  data = await completeOrder(sampleOrder.id);
  const units = data.productionUnits.filter((unit) => unit.order_id === sampleOrder.id);
  assert.ok(units.every((unit) => unit.status === "pronta"));
  const labels = data.productionLabels.filter((label) => label.order_id === sampleOrder.id);
  assert.deepEqual(labels.map((label) => label.production_order_id).sort(),
    approvedLabels.map((label) => label.production_order_id).sort());
  pass(`produção concluída etapa a etapa (${units.flatMap((unit) => unit.steps).length} etapas); pedido Concluído com as mesmas 6 etiquetas da aprovação.`);

  // 6. Etiquetas: registro de impressão idempotente.
  const printInput = {
    idempotencyKey: randomUUID(),
    printedBy: "Operador de teste",
    labels: labels.map((label) => ({ productionOrderId: label.production_order_id, versionNumber: label.version_number })),
  };
  const printed = await operations("record_production_label_prints", printInput);
  assert.ok(printed.printRequest);
  await operations("record_production_label_prints", printInput);
  pass("solicitação de impressão das 6 etiquetas registrada e repetida sem erro.");

  // 7. Desfazer a última conclusão de uma peça, como o botão Desfazer, e concluir de novo.
  const concludedOrder = data.orders.find((order) => order.id === sampleOrder.id);
  const correction = units.map((unit) => productionReversal(unit, data.productionUnits, concludedOrder))
    .find((entry) => entry && !entry.blockedReason);
  assert.ok(correction, "nenhuma conclusão disponível para desfazer");
  const lastStep = correction.step;
  await operations("reopen_production_step", {
    stepId: lastStep.id,
    expectedEndAt: lastStep.actual_end_at,
    reason: "Conclusão marcada por engano no teste",
    responsible: "Operador de teste",
  });
  data = await bootstrap();
  assert.notEqual(data.orders.find((order) => order.id === sampleOrder.id).status, "concluido");
  const reopenedLabels = data.productionLabels.filter((label) => label.order_id === sampleOrder.id);
  assert.equal(reopenedLabels.length, 6);
  await operations("record_production_label_prints", {
    idempotencyKey: randomUUID(),
    printedBy: "Operador de teste",
    labels: [{ productionOrderId: reopenedLabels[0].production_order_id, versionNumber: reopenedLabels[0].version_number }],
  });
  data = await completeOrder(sampleOrder.id);
  assert.equal(data.productionLabels.filter((label) => label.order_id === sampleOrder.id).length, 6);
  pass("etapa reaberta com responsável e motivo; as 6 etiquetas continuam impressas com o pedido reaberto, que é concluído de novo.");

  // 7b. Forma pronta: 1 dia útil de preparação; sem forma, 5 dias úteis.
  const moldHeader = await operations("create_order_header", { clientName: "Cliente da forma pronta", startDate: today });
  const moldOrderId = moldHeader.order.orderId ?? moldHeader.order.id;
  for (const [x, moldReady] of [[30, true], [35, false]]) {
    const added = await operations("add_order_piece_item", {
      orderId: moldOrderId, pieceKind: "pilar", quantity: 2, dimensionXcm: x, dimensionYcm: 300, dimensionZcm: x, moldReady,
    });
    noPlanningFailure(`pilar ${x}`, added.planning);
  }
  await call("confirm-production-plan", { confirmScenario: true, orderIds: [moldOrderId], idempotencyKey: randomUUID() });
  data = await bootstrap();
  const moldItems = data.orders.find((order) => order.id === moldOrderId).items;
  assert.deepEqual(moldItems.map((item) => item.mold_ready), [true, false]);
  const workingDaysOf = (step) => {
    const dates = [];
    const local = (instant) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(instant));
    for (let date = local(step.planned_start_at); date <= local(step.planned_end_at); date = addDays(date, 1)) {
      if (![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) dates.push(date);
    }
    return dates.length;
  };
  const preparationDays = moldItems.map((item) => {
    const units = data.productionUnits.filter((unit) => unit.order_item_id === item.id);
    const preparation = units.flatMap((unit) => unit.steps).filter((step) => step.step_kind === "preparacao");
    assert.equal(preparation.length, 1, "uma preparação por seção");
    return workingDaysOf(preparation[0]);
  });
  assert.deepEqual(preparationDays, [1, 5]);
  pass("forma pronta prepara em 1 dia útil e forma nova em 5 dias úteis, no mesmo pedido.");

  // 7c. Feriado depois do início da produção: as etapas pendentes são adiadas.
  const localDay = (instant) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(instant));
  const moldSteps = () => data.productionUnits.filter((unit) => unit.order_id === moldOrderId).flatMap((unit) => unit.steps);
  const readyItem = moldItems.find((item) => item.mold_ready);
  const readyPreparation = data.productionUnits.filter((unit) => unit.order_item_id === readyItem.id)
    .flatMap((unit) => unit.steps).find((step) => step.step_kind === "preparacao");
  await operations("complete_production_step", { stepId: readyPreparation.id });
  data = await bootstrap();
  const startedCasting = moldSteps().find((step) => step.step_kind === "concretagem" && step.status === "in_progress");
  assert.ok(startedCasting, "a concretagem da forma pronta começou");
  const blockedDay = localDay(startedCasting.planned_start_at);
  const holidayAfterStart = await calendar("save_activity", { name: "Feriado com obra iniciada", kind: "feriado", startDate: blockedDay, endDate: blockedDay });
  assert.equal(holidayAfterStart.days.find((day) => day.date === blockedDay)?.is_working, false);
  assert.ok(holidayAfterStart.planning.shiftedUnitCount >= 2, "as peças da concretagem iniciada foram adiadas");
  noPlanningFailure("feriado com obra iniciada", holidayAfterStart.planning);
  data = await bootstrap();
  assert.ok(!moldSteps().some((step) => ["concretagem", "acabamento"].includes(step.step_kind) && localDay(step.planned_start_at) === blockedDay),
    "nenhuma concretagem ou acabamento ficou no feriado");
  assert.ok(moldSteps().some((step) => step.step_kind === "concretagem" && step.status === "in_progress"), "a concretagem continua em andamento");
  await calendar("delete_activity", { id: holidayAfterStart.saved.id });
  pass("feriado com produção iniciada é gravado e adia a concretagem e as etapas seguintes; a remoção não antecipa nada.");

  // 8. Segundo pedido sem obra: retirada de unidade, ajuste de prazo e exclusão.
  const header = await operations("create_order_header", { clientName: "Cliente avulso de teste", startDate: today });
  const secondOrderId = header.order.orderId ?? header.order.id;
  const plateItem = await operations("add_order_piece_item", {
    orderId: secondOrderId, pieceKind: "placa", quantity: 3, dimensionXcm: 100, dimensionYcm: 200, dimensionZcm: 8,
  });
  noPlanningFailure("placa", plateItem.planning);
  const secondConfirmation = await call("confirm-production-plan", { confirmScenario: true, orderIds: [secondOrderId], idempotencyKey: randomUUID() });
  assert.equal(secondConfirmation.ok, true);
  data = await bootstrap();
  const secondUnits = data.productionUnits.filter((unit) => unit.order_id === secondOrderId);
  assert.equal(secondUnits.length, 3);
  const withdrawal = await operations("withdraw_production_unit", { unitId: secondUnits[0].id });
  noPlanningFailure("retirada", withdrawal.planning);
  data = await bootstrap();
  assert.equal(data.productionUnits.filter((unit) => unit.order_id === secondOrderId && unit.status !== "cancelled").length, 2);
  const delay = await operations("save_delay_adjustment", {
    orderId: secondOrderId,
    reason: "Atraso simulado no teste",
    occurredOn: today,
    adjustedForecastEndDate: addDays(today, 60),
    recordedBy: "Operador de teste",
  });
  assert.equal(delay.ok, true);
  const deleted = await operations("delete_record", { kind: "order", id: secondOrderId });
  noPlanningFailure("exclusão", deleted.planning);
  data = await bootstrap();
  assert.ok(!data.orders.some((order) => order.id === secondOrderId));
  pass("pedido sem obra: placa confirmada, unidade retirada, prazo ajustado e pedido apagado com histórico.");

  // 9. Cadastros avulsos e cálculos.
  const work = data.works[0];
  await operations("save_work", { id: work.id, name: "Obra de teste (editada)", clientId: work.client_id, startDate: work.start_date, status: "ativa" });
  assert.equal((await bootstrap()).works.find((entry) => entry.id === work.id).name, "Obra de teste (editada)");
  const pillar = await operations("save_piece_type", { pieceKind: "pilar", dimensionXcm: 40, dimensionYcm: 350, dimensionZcm: 40 });
  noPlanningFailure("pilar", pillar.planning);
  const channelGeometry = { profile: "u_retangular", lengthCm: 100, outerTopWidthCm: 40, outerHeightCm: 30, innerTopWidthCm: 30, innerHeightCm: 25 };
  await operations("save_channel_mold", { channelGeometry });
  const channel = await operations("save_piece_type", { pieceKind: "calha", channelGeometry });
  noPlanningFailure("calha", channel.planning);
  const metrics = await operations("calculate_piece_metrics", { pieceKind: "pilar", x: 30, y: 300, z: 30 });
  assert.ok(metrics.metrics);
  const unusedPiece = data.pieceTypes.find((piece) => piece.piece_kind === "braco");
  const deletedPiece = await operations("delete_record", { kind: "piece_type", id: unusedPiece.id });
  assert.equal(deletedPiece.ok, true);
  const engineering = await call("engineering-admin", { action: "get_configuration" });
  assert.equal(engineering.ok, true);
  pass("obra editada, pilar, forma e peça de calha cadastrados, métricas calculadas, peça sem uso apagada, Engenharia lida.");

  // 10. Painel local: zerar exige o botão do painel e recria os exemplos.
  const panel = await fetch(`${env.url}/__local/`);
  assert.equal(panel.status, 200);
  assert.match(await panel.text(), /Zerar dados de teste/);
  assert.equal((await fetch(`${env.url}/__local/reset`, { method: "POST" })).status, 403);
  const reset = await fetch(`${env.url}/__local/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Prelux-Local": "reset", Origin: env.url },
    body: JSON.stringify({ sampleData: true }),
  });
  assert.equal(reset.status, 200, await reset.clone().text());
  data = await bootstrap();
  assert.equal(data.orders.length, 1);
  assert.equal(data.productionUnits.length, 0);
  pass("painel local recusa chamadas sem o botão e recria o banco com os exemplos.");
}

async function checkPersistence() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "prelux-local-check-"));
  const dataDirectory = path.join(base, "banco");
  try {
    let env = await startLocalEnvironment({ port: 0, dataDirectory, sampleData: false, log });
    assert.equal(env.fresh, true);
    await env.invoke("operations-admin", { action: "save_work", name: "Obra persistida", clientName: "Cliente persistido", startDate: today });
    await env.close();
    env = await startLocalEnvironment({ port: 0, dataDirectory, sampleData: false, log });
    assert.equal(env.fresh, false);
    assert.deepEqual(env.warnings, []);
    const data = await env.invoke("operations-admin", { action: "bootstrap" });
    assert.ok(data.works.some((work) => work.name === "Obra persistida"));
    await env.close();
    pass("banco em disco: dados mantidos ao reabrir, sem migrations pendentes nem avisos.");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

const env = await startLocalEnvironment({ port: 0, dataDirectory: null, log });
let failed = false;
try {
  assert.deepEqual(env.failures, [], "todas as Edge Functions carregam");
  await checkEnvironment(env);
} catch (error) {
  failed = true;
  console.error(`FALHA: ${error.message}`);
} finally {
  await env.close();
}
if (!failed) {
  try {
    await checkPersistence();
  } catch (error) {
    failed = true;
    console.error(`FALHA: ${error.message}`);
  }
}

const serverErrors = logs.filter((line) => / → 5\d\d /.test(line) || /exceção não tratada|Erro no servidor local/.test(line));
if (serverErrors.length) {
  failed = true;
  console.error(`FALHA: o servidor registrou erros internos:\n${serverErrors.join("\n")}`);
}
if (failed) {
  console.error("\nRegistro do servidor local:\n" + logs.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`\nAmbiente local verificado: ${logs.filter((line) => / → \d{3} /.test(line)).length} chamadas às funções, nenhum erro interno.`);
}

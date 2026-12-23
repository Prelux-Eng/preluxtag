/*
 * Ambiente de teste local do PRELUX: site, Edge Functions e banco num só processo.
 *
 * - Site: arquivos de dist/, com PRELUX_CONFIG reescrito para este servidor.
 * - /functions/v1/<nome>: o mesmo handler das Edge Functions publicadas.
 * - Banco: PGlite local (database.mjs), acessado pelo cliente de postgrest.mjs.
 *
 * A página recebe Content-Security-Policy connect-src 'self': o navegador
 * recusa qualquer chamada a outra origem, inclusive ao Supabase de produção.
 */
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { ORGANIZATION_ID, describeDatabase, openDatabase, setEnvironmentValue } from "./database.mjs";
import { loadEdgeFunctions } from "./edge-runtime.mjs";
import { bindDatabase } from "./postgrest.mjs";
import { createSampleData } from "./sample-data.mjs";

export const ROOT = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
export const LOCAL_ANON_KEY = "prelux-ambiente-local-anon";
const LOCAL_SERVICE_KEY = "prelux-ambiente-local-service-role";
const PUBLIC_DIRECTORY = path.join(ROOT, "dist");
const CONNECT_POLICY = "connect-src 'self' data: blob:";
const MAX_BODY_BYTES = 20 * 1024 * 1024;

const CONTENT_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
]);

const CONFIG_BLOCK = /window\.PRELUX_CONFIG\s*=\s*\{[\s\S]*?\};/;
const LOGIN_PILL = /<div class="pill">\s*<span class="dot"><\/span>\s*<span class="pill-full">[^<]*<\/span>\s*<span class="pill-short"([^>]*)>[^<]*<\/span>\s*<\/div>/;
const STRIPE_CSS = "html::before{content:\"\";position:fixed;inset:0 0 auto 0;height:4px;z-index:2147483647;pointer-events:none;"
  + "background:repeating-linear-gradient(135deg,#c96f0f 0 12px,#f2b660 12px 24px)}@media print{html::before{display:none}}";
const LOCAL_HEAD = `<style id="prelux-local-env">${STRIPE_CSS}`
  + ".pill.is-local-env{background:var(--warn-bg,#fff3df);border-color:var(--warn-line,#f0cf98);color:var(--warn,#965600);font-weight:650;text-decoration:none}"
  + ".pill.is-local-env .dot{background:var(--orange,#c96f0f)}</style>\n"
  + "<script>(function(){var p=\"[TESTE] \",t=document.querySelector(\"title\");"
  + "function m(){if(document.title.indexOf(p)!==0)document.title=p+document.title}"
  + "m();if(t)new MutationObserver(m).observe(t,{childList:true,characterData:true,subtree:true})})();</script>";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
const timeLabel = () => new Date().toLocaleTimeString("pt-BR", { hour12: false });
const dateTimeLabel = (value) => value
  ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(value))
  : "—";

/** Troca a configuração pública e marca a página como ambiente de teste. */
export function localizeHtml(html, fileName) {
  let result = html;
  if (result.includes("PRELUX_CONFIG")) {
    if (!CONFIG_BLOCK.test(result)) throw new Error(`Não foi possível substituir PRELUX_CONFIG em ${fileName}.`);
    const config = `window.PRELUX_CONFIG = { supabaseUrl: window.location.origin, supabaseAnonKey: ${JSON.stringify(LOCAL_ANON_KEY)}, `
      + `organizationId: ${JSON.stringify(ORGANIZATION_ID)}, localEnvironment: true };`;
    result = result.replace(CONFIG_BLOCK, () => config);
  }
  result = result.replace(LOGIN_PILL, (_match, shortAttributes) => '<a class="pill is-local-env" href="/__local/" '
    + 'title="Painel do ambiente de teste: registros e opção de zerar os dados"><span class="dot"></span>'
    + `<span class="pill-full">Ambiente de teste local</span><span class="pill-short"${shortAttributes}>Teste</span></a>`);
  result = result.replace("</head>", () => `${LOCAL_HEAD}\n</head>`);
  // Última barreira: a página servida aqui nunca aponta para um projeto Supabase publicado.
  if (/[a-z0-9-]+\.supabase\.co/i.test(result)) throw new Error(`${fileName} ainda contém o endereço de um projeto Supabase publicado.`);
  return result;
}

/** Confere na abertura todas as páginas de dist/: nenhuma pode apontar para o Supabase publicado. */
function assertPagesAreLocal() {
  const pending = [PUBLIC_DIRECTORY];
  while (pending.length) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(fullPath);
      else if (entry.name.toLowerCase().endsWith(".html")) {
        localizeHtml(fs.readFileSync(fullPath, "utf8"), path.relative(ROOT, fullPath));
      }
    }
  }
}

/** Ocupa e libera a porta: com ela em uso, o erro EADDRINUSE vem antes de o banco ser aberto. */
function assertPortAvailable(port, host) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(port, host, () => probe.close(() => resolve()));
  });
}

function localizeManifest(text) {
  const manifest = JSON.parse(text);
  manifest.name = `${manifest.name || "PRELUX"} (teste local)`;
  manifest.short_name = "PRELUX teste";
  return JSON.stringify(manifest, null, 2);
}

function sendText(res, status, message, extraHeaders = {}) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extraHeaders });
  res.end(message);
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Requisição grande demais para o ambiente local."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const HOP_BY_HOP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "expect"]);

function requestHeaders(req) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(name) || value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

function actionOf(body) {
  try {
    const parsed = JSON.parse(body.toString("utf8") || "{}");
    return typeof parsed?.action === "string" ? parsed.action : "";
  } catch {
    return "";
  }
}

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/**
 * Abre o banco, carrega as funções e começa a servir.
 * dataDirectory null usa um banco só em memória (verificações automáticas).
 */
export async function startLocalEnvironment({
  port = 4180,
  host = "127.0.0.1",
  dataDirectory = null,
  reset = false,
  sampleData = true,
  log = (message) => console.log(message),
} = {}) {
  // Falha cedo, antes de tocar no banco: página que aponta para a produção ou porta ocupada.
  assertPagesAreLocal();
  if (port) await assertPortAvailable(port, host);

  const requestContext = new AsyncLocalStorage();
  const state = { db: null, ready: null, fresh: false, warnings: [], resetting: false, closed: false };
  const env = {
    SUPABASE_URL: `http://${host}:${port}`,
    SUPABASE_ANON_KEY: LOCAL_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: LOCAL_SERVICE_KEY,
    PRELUX_ORGANIZATION_ID: ORGANIZATION_ID,
    PRELUX_LOCAL_ENVIRONMENT: "1",
  };

  bindDatabase(() => state.ready, {
    onError: ({ target, error }) => {
      const line = `banco: [${error.code || "?"}] ${error.message}${error.details ? ` · ${error.details}` : ""} (${target})`;
      const context = requestContext.getStore();
      if (context) context.notes.push(line);
      else log(`         ${line}`);
    },
  });

  const openInto = async ({ resetData }) => {
    const opened = await openDatabase({ root: ROOT, dataDirectory, reset: resetData, log: (message) => log(`  ${message}`) });
    state.db = opened.db;
    state.fresh = opened.fresh;
    state.warnings = opened.warnings;
  };
  state.ready = openInto({ resetData: reset }).then(() => state.db);
  await state.ready;

  const { handlers, failures } = await loadEdgeFunctions({ root: ROOT, env });
  for (const failure of failures) log(`  Atenção: a função ${failure.name} não carregou: ${failure.error.message}`);
  if (!handlers.has("operations-admin")) {
    await state.db.close();
    throw new Error("A função operations-admin não carregou; o ambiente local não pode funcionar sem ela.");
  }

  /** Chama uma função no mesmo processo, como o navegador faria. */
  async function invoke(name, payload = {}) {
    const handler = handlers.get(name);
    if (!handler) throw new Error(`Função ${name} não encontrada.`);
    const response = await handler(new Request(`http://${host}/functions/v1/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${LOCAL_ANON_KEY}` },
      body: JSON.stringify(payload),
    }));
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok === false) {
      throw Object.assign(new Error(body?.error || `HTTP ${response.status}`), { status: response.status, body });
    }
    return body;
  }

  async function seedSampleData() {
    const summary = await createSampleData(invoke, { today: todayInSaoPaulo() });
    await setEnvironmentValue(state.db, "sample_data", summary);
    return summary;
  }

  if (state.fresh && sampleData) {
    try {
      const summary = await seedSampleData();
      for (const warning of summary.warnings) log(`  Atenção nos dados de exemplo: ${warning}`);
    } catch (error) {
      log(`  Atenção: os dados de exemplo não foram criados: ${error.message}`);
    }
  }

  /** Apaga o banco e recria a configuração inicial; chamadas novas esperam o fim. */
  async function resetData({ sample = true } = {}) {
    if (state.resetting) throw Object.assign(new Error("O banco já está sendo recriado."), { status: 409 });
    state.resetting = true;
    let release;
    let fail;
    const gate = new Promise((resolve, reject) => { release = resolve; fail = reject; });
    gate.catch(() => {});
    const previous = state.ready;
    state.ready = gate.then(() => state.db);
    try {
      const old = await previous.catch(() => null);
      await old?.close().catch(() => {});
      await openInto({ resetData: true });
      release();
      const summary = sample ? await seedSampleData() : null;
      log(`${timeLabel()}  Banco local recriado${sample ? " com dados de exemplo" : " sem dados de exemplo"}.`);
      return { sampleData: summary };
    } catch (error) {
      fail(error);
      log(`${timeLabel()}  Falha ao recriar o banco local: ${error.message}`);
      throw error;
    } finally {
      state.resetting = false;
    }
  }

  async function describe() {
    const db = await state.ready;
    return { ...(await describeDatabase(db)), dataDirectory, warnings: state.warnings };
  }

  const server = createServer((req, res) => {
    route(req, res).catch((error) => {
      log(`${timeLabel()}  Erro no servidor local: ${error.stack || error.message}`);
      if (!res.headersSent) sendText(res, Number(error.status) || 500, error.status ? error.message : "Erro no servidor local.");
      else res.destroy();
    });
  });

  let allowedHosts = new Set();
  const isSameOrigin = (req) => {
    const origin = req.headers.origin;
    if (!origin) return true; // chamadas sem navegador (verificação, curl)
    try {
      const parsed = new URL(origin);
      return parsed.protocol === "http:" && parsed.host === req.headers.host;
    } catch {
      return false;
    }
  };

  async function route(req, res) {
    // Recusa nomes de host externos: protege contra DNS rebinding.
    if (!allowedHosts.has(String(req.headers.host || "").toLowerCase())) {
      sendText(res, 421, "Host não permitido no ambiente local.");
      return;
    }
    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    if (url.pathname.startsWith("/functions/v1/")) return handleFunction(req, res, url);
    if (url.pathname === "/__local" || url.pathname.startsWith("/__local/")) return handleAdmin(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Método não permitido.");
      return;
    }
    return serveStatic(req, res, url);
  }

  async function handleFunction(req, res, url) {
    const name = decodeURIComponent(url.pathname.slice("/functions/v1/".length)).split("/")[0];
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: "Origem não permitida no ambiente local." });
      return;
    }
    const handler = handlers.get(name);
    if (!handler) {
      sendJson(res, 404, { code: "NOT_FOUND", message: "Requested function was not found" });
      return;
    }
    // Como verify_jwt=true no Supabase: sem a chave pública, a função nem é chamada.
    const authorization = String(req.headers.authorization || "");
    if (req.method !== "OPTIONS" && authorization !== `Bearer ${LOCAL_ANON_KEY}` && authorization !== `Bearer ${LOCAL_SERVICE_KEY}`) {
      sendJson(res, 401, { code: 401, message: "Invalid JWT" });
      return;
    }
    const body = await readBody(req);
    const started = performance.now();
    const context = { notes: [] };
    let response;
    try {
      response = await requestContext.run(context, () => handler(new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: requestHeaders(req),
        body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : body,
      })));
    } catch (error) {
      context.notes.push(`exceção não tratada na função: ${error.stack || error.message}`);
      response = new Response(JSON.stringify({ error: "Erro interno ao processar a operação." }), {
        status: 500,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }
    const payload = Buffer.from(await response.arrayBuffer());
    const headers = Object.fromEntries(response.headers);
    res.writeHead(response.status, { ...headers, "Cache-Control": "no-store" });
    res.end(payload);

    if (req.method === "OPTIONS") return;
    const action = actionOf(body);
    let detail = "";
    if (response.status >= 400) {
      try { detail = ` · ${JSON.parse(payload.toString("utf8")).error || ""}`; } catch { detail = ""; }
    }
    log(`${timeLabel()}  ${name}${action ? ` · ${action}` : ""} → ${response.status} em ${Math.round(performance.now() - started)} ms${detail}`);
    for (const note of context.notes) log(`         ${note}`);
  }

  async function handleAdmin(req, res, url) {
    if (url.pathname === "/__local") {
      res.writeHead(302, { Location: "/__local/" });
      res.end();
      return;
    }
    if (url.pathname === "/__local/status" && req.method === "GET") {
      sendJson(res, 200, await describe());
      return;
    }
    if (url.pathname === "/__local/reset") {
      if (req.method !== "POST" || !isSameOrigin(req) || req.headers["x-prelux-local"] !== "reset") {
        sendJson(res, 403, { error: "Use o botão do painel do ambiente local para zerar os dados." });
        return;
      }
      let input = {};
      try { input = JSON.parse((await readBody(req)).toString("utf8") || "{}"); } catch { input = {}; }
      try {
        const result = await resetData({ sample: input.sampleData !== false });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, Number(error.status) || 500, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/__local/" && (req.method === "GET" || req.method === "HEAD")) {
      const html = adminPage(await describe());
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": CONNECT_POLICY });
      res.end(req.method === "HEAD" ? undefined : html);
      return;
    }
    sendText(res, 404, "Página não encontrada no painel local.");
  }

  async function serveStatic(req, res, url) {
    let requestedPath;
    try {
      requestedPath = decodeURIComponent(url.pathname);
    } catch {
      sendText(res, 400, "Endereço inválido.");
      return;
    }
    const target = path.resolve(PUBLIC_DIRECTORY, `.${requestedPath}`);
    if (target !== PUBLIC_DIRECTORY && !target.startsWith(`${PUBLIC_DIRECTORY}${path.sep}`)) {
      sendText(res, 403, "Acesso negado.");
      return;
    }
    let filePath;
    try {
      const info = await fs.promises.stat(target);
      filePath = info.isDirectory() ? path.join(target, "index.html") : target;
      if (!(await fs.promises.stat(filePath)).isFile()) throw new Error("não é arquivo");
    } catch {
      sendText(res, 404, "Arquivo não encontrado.");
      return;
    }
    const extension = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": CONTENT_TYPES.get(extension) || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (extension === ".html" || extension === ".webmanifest" || path.basename(filePath) === "sw.js") {
      let text = await fs.promises.readFile(filePath, "utf8");
      if (extension === ".html") {
        text = localizeHtml(text, path.relative(ROOT, filePath));
        headers["Content-Security-Policy"] = CONNECT_POLICY;
      } else if (extension === ".webmanifest") {
        text = localizeManifest(text);
      } else {
        headers["Content-Security-Policy"] = CONNECT_POLICY;
      }
      const buffer = Buffer.from(text, "utf8");
      res.writeHead(200, { ...headers, "Content-Length": buffer.length });
      res.end(req.method === "HEAD" ? undefined : buffer);
      return;
    }
    const size = (await fs.promises.stat(filePath)).size;
    res.writeHead(200, { ...headers, "Content-Length": size });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  }

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    // Outro programa tomou a porta depois da conferência: fecha o banco antes de sair.
    await state.db?.close().catch(() => {});
    throw error;
  }
  const actualPort = server.address().port;
  env.SUPABASE_URL = `http://${host}:${actualPort}`;
  allowedHosts = new Set([`${host}:${actualPort}`, `localhost:${actualPort}`, `127.0.0.1:${actualPort}`].map((value) => value.toLowerCase()));
  const url = `http://${host}:${actualPort}`;

  async function close() {
    if (state.closed) return;
    state.closed = true;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    const db = await state.ready.catch(() => null);
    await db?.close().catch(() => {});
  }

  return { url, port: actualPort, fresh: state.fresh, warnings: state.warnings, failures, invoke, resetData, describe, close };
}

function adminPage({ counts, files, environment, dataDirectory, warnings }) {
  const migrations = files.filter((file) => file.name.startsWith("database/")).map((file) => file.name.replace("database/", ""));
  const sample = environment.sample_data;
  const countItems = [
    ["Clientes", counts.clients], ["Obras", counts.works], ["Peças", counts.piece_types],
    ["Pedidos", counts.orders], ["Unidades", counts.units], ["Etiquetas", counts.labels],
  ].map(([label, value]) => `<div><strong>${escapeHtml(value)}</strong>${escapeHtml(label)}</div>`).join("");
  const warningList = warnings.length
    ? `<div class="warn"><strong>Atenção</strong><ul>${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul></div>`
    : "";
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>[TESTE] PRELUX · Ambiente de teste local</title>
<style>
:root{color-scheme:light dark;--ink:#0d2236;--muted:#5b6b7a;--line:#d8e0e7;--warn:#965600;--warn-bg:#fff3df;--bg:#f3f5f7;--card:#fff;--accent:#06182a;--on-accent:#fff}
@media (prefers-color-scheme:dark){:root{--ink:#e8eef4;--muted:#9fb0c0;--line:#2a3a4a;--warn:#f2b660;--warn-bg:#382a10;--bg:#0b1622;--card:#102131;--accent:#e8eef4;--on-accent:#06182a}}
${STRIPE_CSS}
body{margin:0;font:15px/1.5 system-ui,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:760px;margin:40px auto;padding:0 20px}
h1{margin:8px 0 4px;font-size:26px}h2{margin:0 0 12px;font-size:18px}
.tag{display:inline-block;background:var(--warn-bg);color:var(--warn);border-radius:999px;padding:2px 10px;font-weight:650;font-size:13px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px 24px;margin:16px 0}
.counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:10px}
.counts div{border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--muted)}
.counts strong{display:block;font-size:22px;color:var(--ink)}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}
.warn{margin-top:14px;padding:10px 14px;border-radius:10px;background:var(--warn-bg);color:var(--warn)}.warn ul{margin:6px 0 0;padding-left:18px}
a.button,button{display:inline-block;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
a.button{background:var(--accent);color:var(--on-accent)}button.danger{background:#b42318;color:#fff}button:disabled{opacity:.6;cursor:wait}
label{display:flex;gap:8px;align-items:center;margin:12px 0}
</style>
</head>
<body>
<main>
<span class="tag">Ambiente de teste local</span>
<h1>PRELUX · dados de teste</h1>
<p>Este endereço usa um banco próprio, gravado neste computador. O que você cadastrar aqui não chega ao sistema publicado nem ao Supabase de produção.</p>
<p><a class="button" href="/">Abrir o PRELUX de teste</a></p>
<section class="card"><h2>Registros neste banco</h2><div class="counts">${countItems}</div></section>
<section class="card"><h2>Banco local</h2><dl>
<dt>Pasta</dt><dd>${escapeHtml(dataDirectory || "somente em memória: some ao encerrar")}</dd>
<dt>Criado em</dt><dd>${escapeHtml(dateTimeLabel(environment.created_at))}</dd>
<dt>Dados de exemplo</dt><dd>${sample ? "incluídos na criação" : "não incluídos"}</dd>
<dt>Schema</dt><dd>retrato de produção anterior à 020 e migrations ${escapeHtml(migrations.join(", ") || "—")}</dd>
</dl>${warningList}</section>
<section class="card"><h2>Zerar os dados de teste</h2>
<p>Apaga tudo o que foi cadastrado aqui e recria o banco com a configuração inicial: calendário de segunda a sexta com 480 minutos, parâmetros da Engenharia e catálogo de formas.</p>
<label><input type="checkbox" id="sample" checked /> Incluir a obra, as peças e o pedido de exemplo</label>
<p><button class="danger" id="reset" type="button">Zerar dados de teste</button></p>
<p id="status" role="status"></p>
</section>
</main>
<script>
document.getElementById("reset").addEventListener("click", async (event) => {
  if (!confirm("Apagar todos os dados de teste e recriar o banco local?")) return;
  const button = event.currentTarget;
  const status = document.getElementById("status");
  button.disabled = true;
  status.textContent = "Recriando o banco local…";
  try {
    const response = await fetch("/__local/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Prelux-Local": "reset" },
      body: JSON.stringify({ sampleData: document.getElementById("sample").checked }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Falha ao recriar o banco.");
    status.textContent = "Banco recriado. Recarregue as abas do PRELUX de teste.";
    setTimeout(() => location.reload(), 1200);
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
});
</script>
</body>
</html>`;
}

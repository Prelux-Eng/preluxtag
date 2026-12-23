/*
 * Abre o PRELUX num endereço local de teste: http://127.0.0.1:4180
 *
 *   npm run local              abre o ambiente (cria o banco na primeira vez)
 *   npm run local:reset        apaga os dados de teste e recria o banco
 *   node scripts/local-env/server.mjs --help
 *
 * O banco fica em %LOCALAPPDATA%\PRELUX\ambiente-local\banco, fora do
 * repositório e do OneDrive. Nada é enviado ao Supabase de produção.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { checkRequirements } from "./preflight.mjs";

const HELP = `Ambiente de teste local do PRELUX

Uso: node scripts/local-env/server.mjs [opções]

  --port <número>     porta do endereço local (padrão 4180)
  --reset             apaga os dados de teste e recria o banco antes de abrir
  --empty             ao criar o banco, não inclui obra, peças e pedido de exemplo
  --memory            usa um banco só em memória, descartado ao encerrar
  --data-dir <pasta>  guarda o banco em outra pasta
  --no-open           não abre o navegador
  --help              mostra esta ajuda
`;

function parseArguments(argv) {
  const options = { port: 4180, reset: false, sampleData: true, memory: false, open: true, baseDirectory: null };
  for (let index = 0; index < argv.length; index += 1) {
    const [flag, inlineValue] = argv[index].split(/=(.*)/s);
    const value = () => {
      if (inlineValue !== undefined) return inlineValue;
      index += 1;
      if (argv[index] === undefined) throw new Error(`Informe um valor para ${flag}.`);
      return argv[index];
    };
    if (flag === "--port") options.port = Number(value());
    else if (flag === "--reset") options.reset = true;
    else if (flag === "--empty") options.sampleData = false;
    else if (flag === "--memory") options.memory = true;
    else if (flag === "--data-dir") options.baseDirectory = path.resolve(value());
    else if (flag === "--no-open") options.open = false;
    else if (flag === "--help" || flag === "-h") options.help = true;
    else throw new Error(`Opção desconhecida: ${argv[index]}. Use --help para ver as opções.`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("A porta deve ser um número entre 1 e 65535.");
  }
  return options;
}

function processIsRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Verdadeiro quando child é parent ou fica dentro dele. No Windows, sem diferenciar maiúsculas. */
function isInside(parent, child) {
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const relative = path.relative(normalize(parent), normalize(child));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * O banco não pode ficar no repositório, onde iria para o git, nem no OneDrive,
 * cuja sincronização pode corromper os arquivos do PostgreSQL.
 */
function assertSafeDataLocation(baseDirectory) {
  const repository = path.resolve(import.meta.dirname, "..", "..");
  if (isInside(repository, baseDirectory)) {
    throw new Error(`A pasta do banco não pode ficar dentro do repositório: ${baseDirectory}. Use uma pasta fora dele ou deixe o padrão.`);
  }
  const synced = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(Boolean);
  if (synced.some((folder) => isInside(folder, baseDirectory))) {
    throw new Error(`A pasta do banco não pode ficar no OneDrive: ${baseDirectory}. A sincronização pode corromper os arquivos do PostgreSQL. Use uma pasta fora dele ou deixe o padrão.`);
  }
}

/**
 * Verdadeiro só quando a porta do endereço gravado recusa a conexão: nada escuta ali.
 * Um servidor ocupado, por exemplo recriando o banco, ainda aceita a conexão.
 */
function addressRefuses(url) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      resolve(false);
      return;
    }
    const socket = net.connect({ host: target.hostname, port: Number(target.port) || 80 });
    const finish = (refused) => {
      socket.destroy();
      resolve(refused);
    };
    socket.setTimeout(1500, () => finish(false));
    socket.once("connect", () => finish(false));
    socket.once("error", (error) => finish(error.code === "ECONNREFUSED"));
  });
}

/**
 * Impede dois servidores no mesmo banco: o PGlite aceita um só processo.
 * Com o processo do registro vivo, a trava só é retomada se o endereço gravado
 * recusar a conexão, sinal de que o número do processo foi reaproveitado.
 */
async function acquireLock(lockFile) {
  let current = null;
  try {
    current = JSON.parse(fs.readFileSync(lockFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if (current?.pid && current.pid !== process.pid && processIsRunning(current.pid)) {
    // Sem endereço, o outro processo ainda está criando o banco.
    if (!current.url || !(await addressRefuses(current.url))) {
      const where = current.url ? `já está aberto em ${current.url}` : "está sendo aberto";
      throw new Error(`O ambiente de teste ${where} pelo processo ${current.pid}. Use esse terminal ou encerre-o. `
        + `Se ele já foi fechado, apague o arquivo ${lockFile}.`);
    }
  }
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
}

/** Apaga a trava só se ela ainda for deste processo. */
function releaseLock(lockFile) {
  try {
    if (JSON.parse(fs.readFileSync(lockFile, "utf8"))?.pid !== process.pid) return;
  } catch {
    return;
  }
  fs.rmSync(lockFile, { force: true });
}

function openBrowser(url) {
  const [command, args] = process.platform === "win32"
    ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {
    // Sem navegador disponível: o endereço já aparece no terminal.
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const problems = checkRequirements();
  if (problems.length) throw new Error(problems.join(" "));
  // Carregados só depois da conferência: dependem do PGlite e do Node recente.
  const { defaultBaseDirectory } = await import("./database.mjs");
  const { startLocalEnvironment } = await import("./environment.mjs");
  const baseDirectory = options.baseDirectory || defaultBaseDirectory();
  if (!options.memory) assertSafeDataLocation(baseDirectory);
  const dataDirectory = options.memory ? null : path.join(baseDirectory, "banco");
  const lockFile = options.memory ? null : path.join(baseDirectory, "servidor.json");
  if (lockFile) await acquireLock(lockFile);

  console.log("PRELUX · ambiente de teste local");
  console.log(options.reset ? "  Recriando o banco de teste…" : "  Abrindo o banco de teste…");
  let environment;
  try {
    environment = await startLocalEnvironment({
      port: options.port,
      dataDirectory,
      reset: options.reset,
      sampleData: options.sampleData,
    });
  } catch (error) {
    if (lockFile) releaseLock(lockFile);
    if (error.code === "EADDRINUSE") {
      throw new Error(`A porta ${options.port} já está em uso. Feche o outro programa ou use --port 4181.`);
    }
    throw error;
  }
  if (lockFile) fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, url: environment.url, startedAt: new Date().toISOString() }));

  console.log("");
  console.log(`  Endereço:  ${environment.url}`);
  console.log(`  Painel:    ${environment.url}/__local/  (registros e botão para zerar os dados)`);
  console.log(`  Banco:     ${dataDirectory || "somente em memória"}${environment.fresh ? " (criado agora)" : ""}`);
  for (const warning of environment.warnings) console.log(`  Atenção:   ${warning}`);
  console.log("");
  console.log("  Tudo o que for cadastrado aqui fica neste computador. Nada é enviado ao Supabase de produção.");
  console.log("  Para encerrar, pressione Ctrl+C.");
  console.log("");
  if (options.open) openBrowser(environment.url);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log("\nEncerrando o ambiente de teste…");
    await environment.close();
    if (lockFile) releaseLock(lockFile);
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(signal, stop);
}

main().catch((error) => {
  console.error(`\nNão foi possível abrir o ambiente de teste: ${error.message}`);
  process.exitCode = 1;
});

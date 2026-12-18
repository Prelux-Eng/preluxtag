/*
 * Executa as Edge Functions de supabase/functions no Node, sem alterar o código.
 *
 * Cada index.ts registra seu handler com Deno.serve(). Ao carregar os arquivos
 * dessa pasta, um gancho de módulos declara um Deno mínimo (serve e env) só
 * dentro deles e captura o handler. O import remoto do supabase-js passa a
 * apontar para o cliente local (postgrest.mjs). O Node 26 remove os tipos do
 * TypeScript sozinho, como o Deno faz.
 */
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const SUPABASE_JS = /^https:\/\/esm\.sh\/@supabase\/supabase-js@/;
const REMOTE_SPECIFIER = /^(https?:|jsr:|npm:)/;
const DENO_KEY = Symbol.for("prelux.local-env.deno");
const localClientUrl = new URL("./postgrest.mjs", import.meta.url).href;

// O Node avalia cada módulo uma vez por processo: os handlers ficam guardados
// aqui e um novo ambiente no mesmo processo só troca as variáveis de ambiente.
let runtime = null;

function installHooks(functionsUrl) {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (SUPABASE_JS.test(specifier)) return { url: localClientUrl, shortCircuit: true };
      if (REMOTE_SPECIFIER.test(specifier) && context.parentURL?.startsWith(functionsUrl)) {
        throw new Error(`Ambiente local: o import "${specifier}" não tem equivalente local. Mapeie-o em scripts/local-env/edge-runtime.mjs.`);
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.startsWith(functionsUrl) || !["module", "module-typescript"].includes(result.format)) return result;
      const source = typeof result.source === "string" ? result.source : Buffer.from(result.source).toString("utf8");
      // Na mesma linha do início do arquivo, para preservar a numeração nos erros.
      return { ...result, source: `const Deno = globalThis[Symbol.for("prelux.local-env.deno")];${source}`, shortCircuit: true };
    },
  });
}

/** Carrega todas as funções e devolve os handlers por nome. */
export async function loadEdgeFunctions({ root, env }) {
  const directory = path.join(root, "supabase", "functions");
  const functionsUrl = pathToFileURL(directory).href + "/";
  if (runtime) {
    if (runtime.functionsUrl !== functionsUrl) throw new Error("O ambiente local já carregou funções de outra pasta neste processo.");
    runtime.env = env;
    return { handlers: runtime.handlers, failures: runtime.failures };
  }
  installHooks(functionsUrl);

  const handlers = new Map();
  const failures = [];
  runtime = { functionsUrl, env, handlers, failures };
  let loading = null;
  globalThis[DENO_KEY] = Object.freeze({
    env: Object.freeze({
      get: (name) => runtime.env[name],
      has: (name) => Object.hasOwn(runtime.env, name),
      toObject: () => ({ ...runtime.env }),
    }),
    serve(...args) {
      const handler = args.find((arg) => typeof arg === "function")
        ?? args.find((arg) => typeof arg?.handler === "function")?.handler;
      if (!loading || typeof handler !== "function") {
        throw new Error("Ambiente local: Deno.serve() só é aceito durante o carregamento de uma função.");
      }
      handlers.set(loading, handler);
      return { finished: new Promise(() => {}), shutdown: async () => {}, ref() {}, unref() {} };
    },
  });

  const names = fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_")
      && fs.existsSync(path.join(directory, entry.name, "index.ts")))
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    loading = name;
    try {
      await import(pathToFileURL(path.join(directory, name, "index.ts")).href);
      if (!handlers.has(name)) failures.push({ name, error: new Error("A função não chamou Deno.serve().") });
    } catch (error) {
      failures.push({ name, error });
    } finally {
      loading = null;
    }
  }
  return { handlers, failures };
}

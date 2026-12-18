/*
 * Banco do ambiente local: um PostgreSQL completo (PGlite) gravado fora do
 * repositório, para não sincronizar arquivos de banco com o OneDrive ou o Git.
 *
 * O schema segue o caminho de scripts/test-production-db.mjs: o retrato do
 * schema de produção anterior à 020 (tests/fixtures) e, depois, as migrations
 * database/020 em diante. Antes disso são criados os papéis e os privilégios
 * padrão do Supabase, para que service_role tenha os mesmos acessos do projeto
 * publicado. Migrations novas são aplicadas ao abrir um banco já existente.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

export const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";

// As migrations anteriores à 020 já estão no retrato de tests/fixtures.
const FIRST_MIGRATION_AFTER_FIXTURES = 20;

const SUPABASE_BASE_SQL = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create schema extensions;
create extension pgcrypto with schema extensions;
grant usage on schema public, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema prelux_local;
create table prelux_local.schema_files (
  name text primary key,
  sha256 text not null,
  applied_at timestamptz not null default now()
);
create table prelux_local.environment (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
`;

/** Pasta padrão, fora do repositório: %LOCALAPPDATA%\PRELUX\ambiente-local no Windows. */
export function defaultBaseDirectory() {
  if (process.env.PRELUX_LOCAL_DIR) return path.resolve(process.env.PRELUX_LOCAL_DIR);
  const base = process.platform === "win32"
    ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support")
      : process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(base, "PRELUX", "ambiente-local");
}

// O hash ignora CRLF/LF para não acusar mudança só por causa do checkout.
const fingerprint = (text) => createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");

function schemaSources(root) {
  const fixtures = ["prelux-schema-before-020.sql", "prelux-schema-indexes.sql", "prelux-schema-relations.sql"]
    .map((name) => ({ name: `tests/fixtures/${name}`, file: path.join(root, "tests", "fixtures", name) }));
  const migrations = fs.readdirSync(path.join(root, "database"))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name) && Number(name.slice(0, 3)) >= FIRST_MIGRATION_AFTER_FIXTURES)
    .sort()
    .map((name) => ({ name: `database/${name}`, file: path.join(root, "database", name) }));
  return { fixtures, migrations };
}

async function recordSchemaFile(db, name, sql) {
  await db.query(
    `insert into prelux_local.schema_files (name, sha256) values ($1, $2)
     on conflict (name) do update set sha256 = excluded.sha256, applied_at = now()`,
    [name, fingerprint(sql)],
  );
}

export async function setEnvironmentValue(db, key, value) {
  await db.query(
    `insert into prelux_local.environment (key, value) values ($1, ($2::text)::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

async function applyMigration(db, source, log) {
  const sql = fs.readFileSync(source.file, "utf8");
  try {
    await db.exec(sql);
  } catch (error) {
    throw Object.assign(new Error(`A migration ${source.name} falhou no banco local: ${error.message}`), { cause: error });
  }
  await recordSchemaFile(db, source.name, sql);
  log(`Migration aplicada no banco local: ${source.name}`);
}

async function buildSchema(db, root, log) {
  await db.exec(SUPABASE_BASE_SQL);
  const { fixtures, migrations } = schemaSources(root);
  const [before, indexes, relations] = fixtures.map((source) => ({ ...source, sql: fs.readFileSync(source.file, "utf8") }));
  await db.exec(before.sql);
  await db.exec(indexes.sql);

  // As views do retrato vêm em ordem alfabética: cada uma é criada depois das que ela usa.
  const parts = relations.sql.split(/(?=create view public\.)/);
  await db.exec(parts.shift());
  const views = new Map(parts.map((sql) => [sql.match(/^create view public\.(\w+)/)[1], sql]));
  const created = new Set();
  const createView = async (name) => {
    if (created.has(name)) return;
    const sql = views.get(name);
    for (const dependency of views.keys()) {
      if (dependency !== name && new RegExp(`\\b${dependency}\\b`).test(sql)) await createView(dependency);
    }
    await db.exec(sql);
    created.add(name);
  };
  for (const name of views.keys()) await createView(name);
  for (const source of [before, indexes, relations]) await recordSchemaFile(db, source.name, source.sql);

  for (const migration of migrations) await applyMigration(db, migration, () => {});
  log(`Schema montado: retrato de produção + ${migrations.length} migrations (${migrations.map((m) => path.basename(m.name).slice(0, 3)).join(", ")}).`);

  await db.exec(fs.readFileSync(path.join(root, "scripts", "local-env", "seed.sql"), "utf8"));
  await setEnvironmentValue(db, "created_at", new Date().toISOString());
  await setEnvironmentValue(db, "schema_ready", true);
}

async function isSchemaReady(db) {
  const { rows } = await db.query("select to_regclass('prelux_local.environment') is not null as ok");
  if (!rows[0].ok) return false;
  const ready = await db.query("select value from prelux_local.environment where key = 'schema_ready'");
  return ready.rows[0]?.value === true;
}

/** Aplica migrations novas e avisa quando o banco não corresponde a esta pasta. */
async function applyPendingMigrations(db, root, log) {
  const warnings = [];
  const { fixtures, migrations } = schemaSources(root);
  const applied = new Map((await db.query("select name, sha256 from prelux_local.schema_files")).rows
    .map((row) => [row.name, row.sha256]));
  for (const source of [...fixtures, ...migrations]) {
    const sql = fs.readFileSync(source.file, "utf8");
    if (!applied.has(source.name)) {
      if (fixtures.includes(source)) {
        warnings.push(`O retrato ${source.name} não consta no banco local. Zere o ambiente para recriá-lo.`);
      } else {
        await applyMigration(db, source, log);
      }
    } else if (applied.get(source.name) !== fingerprint(sql)) {
      warnings.push(`${source.name} mudou depois de ser aplicado no banco local. Zere o ambiente para usar a versão atual.`);
    }
  }
  const known = new Set([...fixtures, ...migrations].map((source) => source.name));
  for (const name of applied.keys()) {
    if (!known.has(name)) warnings.push(`O banco local tem ${name}, que não existe nesta pasta (talvez de outra branch).`);
  }
  return warnings;
}

async function createPglite(dataDirectory) {
  return PGlite.create(dataDirectory ?? undefined, { extensions: { pgcrypto } });
}

/**
 * Abre o banco local. Sem dataDirectory, cria um banco só em memória.
 * Retorna fresh=true quando o schema acabou de ser montado.
 */
export async function openDatabase({ root, dataDirectory = null, reset = false, log = () => {} }) {
  if (dataDirectory && reset) await fsp.rm(dataDirectory, { recursive: true, force: true });
  if (dataDirectory) await fsp.mkdir(path.dirname(dataDirectory), { recursive: true });
  let fresh = !dataDirectory || !fs.existsSync(path.join(dataDirectory, "PG_VERSION"));
  let db = await createPglite(dataDirectory);
  if (!fresh && !(await isSchemaReady(db))) {
    log("O banco local ficou incompleto na última criação e será recriado.");
    await db.close();
    await fsp.rm(dataDirectory, { recursive: true, force: true });
    db = await createPglite(dataDirectory);
    fresh = true;
  }
  try {
    if (fresh) await buildSchema(db, root, log);
    const warnings = fresh ? [] : await applyPendingMigrations(db, root, log);
    return { db, fresh, warnings };
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
}

/** Resumo para o painel do ambiente local. */
export async function describeDatabase(db) {
  const counts = (await db.query(`select
      (select count(*)::int from public.clients where is_active) as clients,
      (select count(*)::int from public.works where is_active) as works,
      (select count(*)::int from public.piece_types where is_active) as piece_types,
      (select count(*)::int from public.orders where is_active) as orders,
      (select count(*)::int from public.production_orders) as units,
      (select count(*)::int from public.production_labels) as labels`)).rows[0];
  const files = (await db.query("select name, applied_at from prelux_local.schema_files order by name")).rows;
  const environment = Object.fromEntries((await db.query("select key, value from prelux_local.environment")).rows
    .map((row) => [row.key, row.value]));
  return { counts, files, environment };
}

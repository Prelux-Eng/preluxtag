/*
 * Cliente local compatível com a parte do supabase-js usada pelas Edge Functions.
 *
 * No Supabase, createClient() conversa com o PostgREST por HTTP. No ambiente
 * local, as mesmas chamadas viram SQL no PGlite e seguem as regras do PostgREST
 * que o código percebe: uma transação por chamada, papel service_role, JSON
 * gerado pelo próprio PostgreSQL, no máximo 1000 linhas por leitura e erros com
 * code, message, details e hint. Um recurso fora desse subconjunto falha com
 * uma mensagem explícita, em vez de responder diferente da produção.
 */

const MAX_ROWS = 1000;
const SESSION_SQL = [
  "set local role service_role",
  "set local search_path to public, extensions",
  "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', true)",
].join(";\n");

let databaseProvider = null;
let errorListener = null;
const catalogCache = new WeakMap();

/** Liga o cliente ao banco aberto pelo servidor local. */
export function bindDatabase(provider, { onError } = {}) {
  databaseProvider = provider;
  errorListener = onError || null;
}

/** Mesmo nome e assinatura usados pelas Edge Functions. */
export function createClient(supabaseUrl, supabaseKey) {
  if (!supabaseUrl) throw new Error("supabaseUrl is required.");
  if (!supabaseKey) throw new Error("supabaseKey is required.");
  const unavailable = (name) => ({
    get() { throw unsupported(`supabase.${name}`); },
  });
  return Object.defineProperties({
    from: (relation) => new QueryBuilder(relation),
    rpc: (functionName, args = {}, options = {}) => new RpcBuilder(functionName, args, options),
  }, {
    auth: unavailable("auth"),
    storage: unavailable("storage"),
    functions: unavailable("functions"),
    realtime: unavailable("realtime"),
    channel: unavailable("channel"),
    schema: unavailable("schema"),
  });
}

class LocalPostgrestError extends Error {
  constructor(body, status) {
    super(body.message);
    this.body = body;
    this.status = status;
  }
}

function unsupported(feature) {
  return new LocalPostgrestError({
    code: "LOCAL",
    message: `Ambiente local: ${feature} ainda não é suportado. Amplie scripts/local-env/postgrest.mjs.`,
    details: null,
    hint: null,
  }, 501);
}

function singleRowError(count, clientSide = false) {
  return new LocalPostgrestError({
    code: "PGRST116",
    message: "JSON object requested, multiple (or no) rows returned",
    details: clientSide
      ? `Results contain ${count} rows, application/vnd.pgrst.object+json requires 1 row`
      : `The result contains ${count} rows`,
    hint: null,
  }, 406);
}

const ident = (name) => {
  const text = String(name ?? "");
  if (!text || text.includes("\0")) throw unsupported(`identificador "${text}"`);
  return `"${text.replace(/"/g, '""')}"`;
};

// O PostgREST envia o valor sem tipo e o PostgreSQL o converte para o tipo da
// coluna. Um literal entre aspas tem exatamente esse comportamento.
const literal = (value) => `'${String(value).replace(/\0/g, "").replace(/'/g, "''")}'`;
const relationName = (name) => `public.${ident(name)}`;

function cleanColumns(columns) {
  let quoted = false;
  return [...String(columns ?? "*")].map((char) => {
    if (/\s/.test(char) && !quoted) return "";
    if (char === "\"") quoted = !quoted;
    return char;
  }).join("");
}

function selectList(columns) {
  const cleaned = cleanColumns(columns);
  if (!cleaned || cleaned === "*") return "_t.*";
  if (/[()]/.test(cleaned)) throw unsupported(`seleção com tabelas relacionadas (${cleaned})`);
  return cleaned.split(",").map((item) => {
    if (item === "*") return "_t.*";
    const match = item.match(/^(?:([A-Za-z_][A-Za-z0-9_]*):)?([A-Za-z_][A-Za-z0-9_]*)(?:::([A-Za-z_][A-Za-z0-9_]*(?:\[\])?))?$/);
    if (!match) throw unsupported(`coluna "${item}" na seleção`);
    const [, alias, column, cast] = match;
    const expression = cast ? `_t.${ident(column)}::${cast}` : `_t.${ident(column)}`;
    return `${expression} as ${ident(alias || column)}`;
  }).join(", ");
}

function splitOutsideQuotes(text, separator = ",") {
  const parts = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quoted && index + 1 < text.length) {
      current += text[index + 1];
      index += 1;
    } else if (char === "\"") {
      quoted = !quoted;
    } else if (char === separator && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * Separa as condições de or() nas vírgulas fora de aspas e de parênteses,
 * como o PostgREST: "status.in.(a,b),ativo.eq.true" tem duas condições.
 * O texto de cada condição fica intacto para o parser do filtro.
 * Devolve null se faltar fechar aspas ou parênteses.
 */
function splitConditions(text) {
  const parts = [];
  let current = "";
  let quoted = false;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quoted && index + 1 < text.length) {
      current += char + text[index + 1];
      index += 1;
      continue;
    }
    if (char === "\"") quoted = !quoted;
    else if (!quoted && char === "(") depth += 1;
    else if (!quoted && char === ")") depth -= 1;
    else if (!quoted && depth === 0 && char === ",") {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (quoted || depth !== 0) return null;
  parts.push(current);
  return parts;
}

/** Valor entre aspas numa condição de or(): "a,b" vale a,b. */
function unquoteValue(value) {
  return /^".*"$/s.test(value) ? value.slice(1, -1).replace(/\\(.)/gs, "$1") : value;
}

function parseInList(raw) {
  const text = String(raw ?? "").trim();
  if (!text.startsWith("(") || !text.endsWith(")")) throw unsupported(`lista "${text}" no filtro in`);
  const inner = text.slice(1, -1);
  return inner ? splitOutsideQuotes(inner) : [];
}

const COMPARISONS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" };

function filterSql(filter) {
  if (filter.kind === "invalid") throw filter.error;
  if (filter.kind === "or") return `(${filter.items.map(filterSql).join(" or ")})`;
  const column = `_t.${ident(filter.column)}`;
  let sql;
  if (filter.op === "in") {
    sql = filter.values.length ? `${column} in (${filter.values.map(literal).join(", ")})` : "false";
  } else if (filter.op === "is") {
    const value = String(filter.value).toLowerCase();
    if (!["null", "true", "false", "unknown"].includes(value)) throw unsupported(`valor "${filter.value}" no filtro is`);
    sql = `${column} is ${value}`;
  } else if (filter.op === "like" || filter.op === "ilike") {
    sql = `${column} ${filter.op} ${literal(String(filter.value).replace(/\*/g, "%"))}`;
  } else if (COMPARISONS[filter.op]) {
    sql = `${column} ${COMPARISONS[filter.op]} ${literal(filter.value)}`;
  } else {
    throw unsupported(`operador de filtro "${filter.op}"`);
  }
  return filter.negate ? `not (${sql})` : sql;
}

function whereSql(filters) {
  return filters.length ? ` where ${filters.map(filterSql).join(" and ")}` : "";
}

/** Filtro na sintaxe textual do PostgREST: "status.eq.ativo", "id.in.(a,b)". */
function parseFilterExpression(expression) {
  const match = String(expression).match(/^([A-Za-z_][A-Za-z0-9_]*)\.(not\.)?([a-z]+)\.(.*)$/s);
  if (!match) throw unsupported(`filtro "${expression}"`);
  const [, column, negate, op, value] = match;
  return op === "in"
    ? { column, op, values: parseInList(value), negate: Boolean(negate) }
    : { column, op, value: unquoteValue(value), negate: Boolean(negate) };
}

function catalogFor(db) {
  let cache = catalogCache.get(db);
  if (!cache) {
    cache = { columns: new Map(), primaryKeys: new Map(), functions: new Map() };
    catalogCache.set(db, cache);
  }
  return cache;
}

async function tableColumns(db, tx, relation) {
  const cache = catalogFor(db);
  if (!cache.columns.has(relation)) {
    const { rows } = await tx.query(
      `select a.attname as name from pg_attribute a
       join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = $1 and a.attnum > 0 and not a.attisdropped`,
      [relation],
    );
    cache.columns.set(relation, new Set(rows.map((row) => row.name)));
  }
  return cache.columns.get(relation);
}

async function assertColumns(db, tx, relation, columns) {
  const known = await tableColumns(db, tx, relation);
  if (!known.size) {
    throw new LocalPostgrestError({
      code: "PGRST205",
      message: `Could not find the table 'public.${relation}' in the schema cache`,
      details: null,
      hint: null,
    }, 404);
  }
  for (const column of columns) {
    if (!known.has(column)) {
      throw new LocalPostgrestError({
        code: "PGRST204",
        message: `Could not find the '${column}' column of '${relation}' in the schema cache`,
        details: null,
        hint: null,
      }, 400);
    }
  }
}

async function primaryKey(db, tx, relation) {
  const cache = catalogFor(db);
  if (!cache.primaryKeys.has(relation)) {
    const { rows } = await tx.query(
      `select a.attname as name from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = $1::regclass and i.indisprimary
       order by array_position(i.indkey::int2[], a.attnum)`,
      [`public.${ident(relation)}`],
    );
    cache.primaryKeys.set(relation, rows.map((row) => row.name));
  }
  return cache.primaryKeys.get(relation);
}

async function functionCandidates(db, tx, name) {
  const cache = catalogFor(db);
  if (!cache.functions.has(name)) {
    const { rows } = await tx.query(
      `select p.oid::int as oid, p.proretset as returns_set, p.pronargs as arg_count,
              p.pronargdefaults as default_count, format_type(p.prorettype, null) as return_type,
              (rt.typtype = 'c' or p.prorettype = 'record'::regtype) as returns_row,
              coalesce((
                select json_agg(json_build_object('name', a.name, 'type', format_type(a.type, null), 'mode', a.mode) order by a.position)
                from unnest(
                  coalesce(p.proallargtypes, p.proargtypes::oid[]),
                  coalesce(p.proargnames, array_fill(''::text, array[coalesce(array_length(p.proallargtypes, 1), p.pronargs)])),
                  coalesce(p.proargmodes, array_fill('i'::"char", array[p.pronargs]))
                ) with ordinality as a(type, name, mode, position)
              ), '[]'::json)::text as args
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type rt on rt.oid = p.prorettype
       where n.nspname = 'public' and p.proname = $1 and p.prokind = 'f'`,
      [name],
    );
    cache.functions.set(name, rows.map((row) => {
      const inputs = JSON.parse(row.args).filter((arg) => ["i", "b"].includes(arg.mode));
      const requiredCount = inputs.length - Number(row.default_count || 0);
      return {
        returnsSet: row.returns_set,
        returnsRow: row.returns_row,
        returnType: row.return_type,
        inputs,
        required: new Set(inputs.slice(0, requiredCount).map((arg) => arg.name)),
      };
    }));
  }
  return cache.functions.get(name);
}

/**
 * Status HTTP de um erro do banco, pela tabela de SQLSTATE do PostgREST
 * (docs.postgrest.org, referência de erros). Código fora da tabela vira 400.
 * O 42501 vira 403 porque as funções usam a chave de serviço, que é autenticada.
 */
const STATUS_BY_CODE = {
  "23503": 409, "23505": 409, "25006": 405, "42883": 404, "42P01": 404, "42P17": 500, "42501": 403, "53400": 500, P0001: 400,
};
const STATUS_BY_CLASS = {
  "08": 503, "09": 500, "0L": 403, "0P": 403, "25": 500, "28": 403, "2D": 500, "38": 500, "39": 500, "3B": 500,
  "40": 500, "53": 503, "54": 500, "55": 500, "57": 500, "58": 500, F0: 500, HV: 500, P0: 500, XX: 500,
};

function statusForCode(code) {
  if (!code) return 500; // erro sem SQLSTATE: falha do próprio cliente local
  return STATUS_BY_CODE[code] ?? STATUS_BY_CLASS[code.slice(0, 2)] ?? 400;
}

function toPostgrestError(error) {
  if (error instanceof LocalPostgrestError) return { body: error.body, status: error.status };
  const code = error?.code ? String(error.code) : "";
  return {
    body: {
      code,
      message: String(error?.message || "Erro no banco local."),
      details: error?.detail ?? null,
      hint: error?.hint ?? null,
    },
    status: statusForCode(code),
  };
}

const STATUS_TEXT = { 200: "OK", 201: "Created", 204: "No Content", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 406: "Not Acceptable", 409: "Conflict", 500: "Internal Server Error", 501: "Not Implemented", 503: "Service Unavailable" };

async function runInTransaction(describe, work) {
  if (!databaseProvider) throw new Error("Ambiente local: banco ainda não ligado ao cliente.");
  try {
    const db = await databaseProvider();
    return await db.transaction(async (tx) => {
      await tx.exec(SESSION_SQL);
      return work(db, tx);
    });
  } catch (error) {
    const { body, status } = toPostgrestError(error);
    errorListener?.({ target: describe(), error: body, status });
    return { error: body, data: null, count: null, status, statusText: STATUS_TEXT[status] || "Error" };
  }
}

class FilterBuilder {
  constructor() {
    this.filters = [];
    this.orders = [];
    this.limitCount = null;
    this.offsetCount = 0;
    this.singleMode = null;
    this.throwErrors = false;
  }

  #push(column, op, value, negate = false) {
    this.filters.push(op === "in"
      ? { column, op, values: [...value], negate }
      : { column, op, value, negate });
    return this;
  }

  eq(column, value) { return this.#push(column, "eq", value); }
  neq(column, value) { return this.#push(column, "neq", value); }
  gt(column, value) { return this.#push(column, "gt", value); }
  gte(column, value) { return this.#push(column, "gte", value); }
  lt(column, value) { return this.#push(column, "lt", value); }
  lte(column, value) { return this.#push(column, "lte", value); }
  like(column, pattern) { return this.#push(column, "like", pattern); }
  ilike(column, pattern) { return this.#push(column, "ilike", pattern); }
  is(column, value) { return this.#push(column, "is", value); }

  in(column, values) {
    if (!Array.isArray(values)) throw unsupported("in() sem lista");
    return this.#push(column, "in", values);
  }

  match(query) {
    for (const [column, value] of Object.entries(query || {})) this.eq(column, value);
    return this;
  }

  not(column, operator, value) {
    if (operator === "in") return this.#push(column, "in", parseInList(value), true);
    return this.#push(column, operator, value, true);
  }

  filter(column, operator, value) {
    const negate = String(operator).startsWith("not.");
    const op = negate ? String(operator).slice(4) : String(operator);
    if (op === "in") return this.#push(column, "in", parseInList(value), negate);
    return this.#push(column, op, value, negate);
  }

  or(filters, { foreignTable, referencedTable } = {}) {
    if (foreignTable || referencedTable) throw unsupported("or() em tabela relacionada");
    const text = String(filters);
    if (/(^|,)(and|or|not\.and|not\.or)\(/.test(text)) throw unsupported("or() com grupos aninhados");
    const conditions = splitConditions(text);
    if (!conditions) {
      // Como o PostgREST: a condição malformada volta como erro 400 no resultado, sem exceção.
      this.filters.push({ kind: "invalid", error: new LocalPostgrestError({
        code: "PGRST100", message: `"failed to parse logic tree ((${text}))"`, details: "unexpected end of input", hint: null,
      }, 400) });
      return this;
    }
    this.filters.push({ kind: "or", items: conditions.map(parseFilterExpression) });
    return this;
  }

  order(column, { ascending = true, nullsFirst, foreignTable, referencedTable } = {}) {
    if (foreignTable || referencedTable) throw unsupported("order() em tabela relacionada");
    const nulls = nullsFirst === undefined ? "" : nullsFirst ? " nulls first" : " nulls last";
    this.orders.push(`_t.${ident(column)} ${ascending ? "asc" : "desc"}${nulls}`);
    return this;
  }

  limit(count, { foreignTable, referencedTable } = {}) {
    if (foreignTable || referencedTable) throw unsupported("limit() em tabela relacionada");
    this.limitCount = Number(count);
    return this;
  }

  range(from, to, { foreignTable, referencedTable } = {}) {
    if (foreignTable || referencedTable) throw unsupported("range() em tabela relacionada");
    this.offsetCount = Number(from);
    this.limitCount = Number(to) - Number(from) + 1;
    return this;
  }

  single() { this.singleMode = "single"; return this; }
  maybeSingle() { this.singleMode = "maybe"; return this; }
  throwOnError() { this.throwErrors = true; return this; }
  returns() { return this; }
  abortSignal() { return this; }
  csv() { throw unsupported("csv()"); }
  geojson() { throw unsupported("geojson()"); }
  explain() { throw unsupported("explain()"); }

  pagination() {
    const limit = this.limitCount ?? MAX_ROWS;
    const offset = this.offsetCount || 0;
    if (!Number.isInteger(limit) || limit < 0 || !Number.isInteger(offset) || offset < 0) {
      throw unsupported(`paginação limit=${this.limitCount} offset=${this.offsetCount}`);
    }
    return ` limit ${Math.min(limit, MAX_ROWS)}${offset ? ` offset ${offset}` : ""}`;
  }

  /** Aplica single/maybeSingle como o postgrest-js 1.x faz. */
  shapeRows(rows, isRead) {
    if (!this.singleMode) return rows;
    if (rows.length === 1) return rows[0];
    if (this.singleMode === "maybe" && rows.length === 0) return null;
    throw singleRowError(rows.length, this.singleMode === "maybe" && isRead);
  }

  then(onFulfilled, onRejected) {
    return this.execute().then((result) => {
      if (this.throwErrors && result.error) throw Object.assign(new Error(result.error.message), result.error);
      return result;
    }).then(onFulfilled, onRejected);
  }
}

class QueryBuilder extends FilterBuilder {
  constructor(relation) {
    super();
    this.relation = String(relation);
    this.method = "GET";
    this.columns = "*";
    this.returning = null;
    this.values = null;
    this.countMode = null;
    this.head = false;
  }

  select(columns = "*", { head = false, count } = {}) {
    if (this.method === "GET") {
      this.columns = columns;
      this.head = Boolean(head);
      this.countMode = count || null;
    } else {
      this.returning = columns;
    }
    return this;
  }

  insert(values, { count, defaultToNull = true } = {}) {
    return this.#write("POST", values, { count, defaultToNull });
  }

  upsert(values, { onConflict, ignoreDuplicates = false, count, defaultToNull = true } = {}) {
    this.upsertTarget = onConflict ? String(onConflict) : null;
    this.ignoreDuplicates = Boolean(ignoreDuplicates);
    this.isUpsert = true;
    return this.#write("POST", values, { count, defaultToNull });
  }

  update(values, { count } = {}) {
    return this.#write("PATCH", values, { count });
  }

  delete({ count } = {}) {
    return this.#write("DELETE", null, { count });
  }

  #write(method, values, { count, defaultToNull = true }) {
    this.method = method;
    this.values = values;
    this.countMode = count || null;
    this.defaultToNull = defaultToNull;
    return this;
  }

  describe() {
    const verb = { GET: "leitura", POST: this.isUpsert ? "upsert" : "inclusão", PATCH: "atualização", DELETE: "exclusão" }[this.method];
    return `tabela ${this.relation} (${verb})`;
  }

  execute() {
    return runInTransaction(() => this.describe(), async (db, tx) => {
      const result = this.method === "GET"
        ? await this.#read(db, tx)
        : await this.#mutate(db, tx);
      return { error: null, count: null, statusText: STATUS_TEXT[result.status], ...result };
    });
  }

  async #read(db, tx) {
    await assertColumns(db, tx, this.relation, []);
    const where = whereSql(this.filters);
    const order = this.orders.length ? ` order by ${this.orders.join(", ")}` : "";
    const sql = `select coalesce(json_agg(_r), '[]'::json)::text as body from (`
      + `select ${selectList(this.columns)} from ${relationName(this.relation)} as _t${where}${order}${this.pagination()}`
      + `) as _r`;
    const { rows } = await tx.query(sql);
    let count = null;
    if (this.countMode) {
      count = (await tx.query(`select count(*)::int as n from ${relationName(this.relation)} as _t${where}`)).rows[0].n;
    }
    if (this.head) return { data: null, count, status: 200 };
    return { data: this.shapeRows(JSON.parse(rows[0].body), true), count, status: 200 };
  }

  async #mutate(db, tx) {
    const returning = this.returning === null ? "1 as _" : selectList(this.returning);
    let sql;
    let params = [];
    if (this.method === "POST") {
      // Como no postgrest-js: um objeto usa as chaves que sobrevivem ao JSON;
      // uma lista usa a união das chaves de todas as linhas.
      const serialized = JSON.parse(JSON.stringify(this.values ?? {}));
      const rows = Array.isArray(serialized) ? serialized : [serialized];
      const columns = Array.isArray(this.values)
        ? [...new Set(this.values.flatMap((row) => Object.keys(row ?? {})))]
        : Object.keys(serialized);
      if (!columns.length) throw unsupported("inclusão sem colunas");
      if (!this.defaultToNull && rows.some((row) => columns.some((column) => !Object.hasOwn(row, column)))) {
        throw unsupported("defaultToNull: false com linhas de colunas diferentes");
      }
      await assertColumns(db, tx, this.relation, columns);
      const list = columns.map(ident).join(", ");
      let conflict = "";
      if (this.isUpsert) {
        const target = this.upsertTarget
          ? this.upsertTarget.split(",").map((column) => column.trim()).filter(Boolean)
          : await primaryKey(db, tx, this.relation);
        if (!target.length) throw unsupported(`upsert em ${this.relation} sem chave primária`);
        conflict = this.ignoreDuplicates
          ? ` on conflict (${target.map(ident).join(", ")}) do nothing`
          : ` on conflict (${target.map(ident).join(", ")}) do update set ${columns.map((column) => `${ident(column)} = excluded.${ident(column)}`).join(", ")}`;
      }
      sql = `with _written as (insert into ${relationName(this.relation)} as _t (${list}) `
        + `select ${list} from json_populate_recordset(null::${relationName(this.relation)}, ($1::text)::json)`
        + `${conflict} returning ${returning}) `
        + `select coalesce(json_agg(_written), '[]'::json)::text as body, count(*)::int as n from _written`;
      params = [JSON.stringify(rows)];
    } else if (this.method === "PATCH") {
      const serialized = JSON.parse(JSON.stringify(this.values ?? {}));
      const columns = Object.keys(serialized);
      if (!columns.length) throw unsupported("atualização sem colunas");
      await assertColumns(db, tx, this.relation, columns);
      sql = `with _payload as (select * from json_populate_record(null::${relationName(this.relation)}, ($1::text)::json)), `
        + `_written as (update ${relationName(this.relation)} as _t set ${columns.map((column) => `${ident(column)} = _payload.${ident(column)}`).join(", ")} `
        + `from _payload${whereSql(this.filters)} returning ${returning}) `
        + `select coalesce(json_agg(_written), '[]'::json)::text as body, count(*)::int as n from _written`;
      params = [JSON.stringify(serialized)];
    } else {
      sql = `with _written as (delete from ${relationName(this.relation)} as _t${whereSql(this.filters)} returning ${returning}) `
        + `select coalesce(json_agg(_written), '[]'::json)::text as body, count(*)::int as n from _written`;
    }
    const { rows } = await tx.query(sql, params);
    const affected = rows[0].n;
    const count = this.countMode ? affected : null;
    if (this.singleMode && affected > 1) throw singleRowError(affected);
    const created = this.method === "POST";
    if (this.returning === null) {
      if (this.singleMode === "single" && affected !== 1) throw singleRowError(affected);
      return { data: null, count, status: created ? 201 : 204 };
    }
    return { data: this.shapeRows(JSON.parse(rows[0].body), false), count, status: created ? 201 : 200 };
  }
}

class RpcBuilder extends FilterBuilder {
  constructor(functionName, args, { head = false, get = false, count } = {}) {
    super();
    this.functionName = String(functionName);
    this.args = JSON.parse(JSON.stringify(args ?? {}));
    this.head = Boolean(head);
    this.columns = "*";
    if (get) throw unsupported("rpc() com get: true");
    if (count) throw unsupported("rpc() com count");
  }

  select(columns = "*") {
    this.columns = columns;
    return this;
  }

  describe() {
    return `rpc ${this.functionName}`;
  }

  execute() {
    return runInTransaction(() => this.describe(), async (db, tx) => {
      const keys = Object.keys(this.args);
      const candidates = await functionCandidates(db, tx, this.functionName);
      const match = candidates.find((candidate) => {
        const names = new Set(candidate.inputs.map((arg) => arg.name));
        return keys.every((key) => names.has(key)) && [...candidate.required].every((name) => keys.includes(name));
      });
      if (!match) {
        throw new LocalPostgrestError({
          code: "PGRST202",
          message: `Could not find the function public.${this.functionName}(${[...keys].sort().join(", ")}) in the schema cache`,
          details: candidates.length ? "Os nomes dos argumentos não correspondem à assinatura da função." : null,
          hint: null,
        }, 404);
      }

      const provided = match.inputs.filter((arg) => keys.includes(arg.name));
      const call = `public.${ident(this.functionName)}(${provided.map((arg) => `${ident(arg.name)} => _a.${ident(arg.name)}`).join(", ")})`;
      const source = provided.length
        ? ` from json_to_record(($1::text)::json) as _a(${provided.map((arg) => `${ident(arg.name)} ${arg.type}`).join(", ")})`
        : "";
      const params = provided.length ? [JSON.stringify(this.args)] : [];
      const hasModifiers = this.filters.length || this.orders.length || this.limitCount !== null || cleanColumns(this.columns) !== "*";

      if (match.returnType === "void") {
        if (hasModifiers) throw unsupported("filtros em rpc() sem retorno");
        await tx.query(`select ${call}${source}`, params);
        return { error: null, data: null, count: null, status: 204, statusText: STATUS_TEXT[204] };
      }

      if (match.returnsSet) {
        const from = provided.length ? `${source.slice(6)}, lateral ${call}` : call;
        const body = match.returnsRow
          ? `select coalesce(json_agg(_r), '[]'::json)::text as body from (select ${selectList(this.columns)} from ${from} as _t${whereSql(this.filters)}${this.orders.length ? ` order by ${this.orders.join(", ")}` : ""}${this.pagination()}) as _r`
          : `select coalesce(json_agg(_s._v), '[]'::json)::text as body from (select _t._v from ${from} as _t(_v)${this.pagination()}) as _s`;
        if (!match.returnsRow && hasModifiers) throw unsupported("filtros em rpc() que retorna valores simples");
        const { rows } = await tx.query(body, params);
        const data = this.head ? null : this.shapeRows(JSON.parse(rows[0].body), false);
        return { error: null, data, count: null, status: 200, statusText: STATUS_TEXT[200] };
      }

      if (hasModifiers) throw unsupported("filtros em rpc() que retorna uma única linha ou valor");
      const sql = match.returnsRow
        ? `select to_json(_t)::text as body from ${provided.length ? `${source.slice(6)}, lateral ${call}` : call} as _t`
        : `select to_json(${call})::text as body${source}`;
      const { rows } = await tx.query(sql, params);
      const data = this.head ? null : JSON.parse(rows[0]?.body ?? "null");
      return { error: null, data, count: null, status: 200, statusText: STATUS_TEXT[200] };
    });
  }
}

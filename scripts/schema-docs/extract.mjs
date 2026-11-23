// 确定性提取：在内存 SQLite 里逐个应用迁移，读回最终结构。输出只取决于迁移文件内容。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

// 每个迁移归一成 { name, id, sql, statements }：sql 只用于指纹，重放按 statements 逐条执行。
export async function listMigrations(root, store) {
  if (store.kind === "sql-dir") return listSqlDir(root, store);
  if (store.kind === "do-ts-array") return listDoTsArray(root, store);
  if (store.kind === "do-ts-sets") return listDoTsSets(root, store);
  throw new Error(
    `存储 ${store.id} 的 kind "${store.kind}" 不认识（sql-dir | do-ts-array | do-ts-sets）`,
  );
}

function listSqlDir(root, store) {
  const dir = path.join(root, store.migrations);
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => {
      const sql = fs.readFileSync(path.join(dir, name), "utf8");
      return { name, id: name.match(/^(\d+)/)?.[1] ?? name, sql, statements: [sql] };
    });
}

// DO SQLite：迁移是 TS 里的 `{ version, up(sql) }[]`（如 OWNER_SCHEMA_MIGRATIONS）。直接 import 该模块，
// 用只记录不执行的 SqlExecutor 跑每个 up()，拿到它真正会发给 `ctx.storage.sql.exec` 的语句序列——
// 与 DO 运行时同源，不靠正则从 TS 源码里抠字符串（up() 里内联的 sql.exec 也覆盖到）。
async function listDoTsArray(root, store) {
  const { tsImport } = await import("tsx/esm/api");
  const file = path.join(root, store.migrations);
  const mod = await tsImport(pathToFileURL(file).href, import.meta.url);
  const list = mod[store.export];
  if (!Array.isArray(list))
    throw new Error(
      `${store.migrations} 没有导出数组 ${store.export}（stores.mjs 的 export 字段）`,
    );
  return recordMigrations(list, store.export, "");
}

// 按命名空间的 DO SQLite（`@sigla/do-sqlite`，ADR-0327 §4）：`exports` 按组合根的顺序列出各 `MigrationSet`；
// 先放 runner 自建的版本账表，再逐集展平成 `<namespace>/v<n>`。
async function listDoTsSets(root, store) {
  const { tsImport } = await import("tsx/esm/api");
  const runner = await tsImport(
    pathToFileURL(path.join(root, "packages/do-sqlite/src/migrate.ts")).href,
    import.meta.url,
  );
  const ledgerSql = runner.SCHEMA_MIGRATIONS_DDL;
  const ledger = { name: "runner", id: "runner", sql: ledgerSql, statements: [ledgerSql] };
  // 一个 DO 的迁移集可分住多个 context（组合根按序组合，ADR-0327 §4）：`sources` 逐个模块列出；缺省 = 单模块的 `migrations` + `exports`。
  const sources = store.sources ?? [{ migrations: store.migrations, exports: store.exports }];
  const sets = [];
  for (const source of sources) {
    const mod = await tsImport(
      pathToFileURL(path.join(root, source.migrations)).href,
      import.meta.url,
    );
    for (const name of source.exports) {
      const set = mod[name];
      if (!set || !Array.isArray(set.migrations))
        throw new Error(
          `${source.migrations} 没有导出迁移集 ${name}（stores.mjs 的 exports 字段）`,
        );
      sets.push(recordMigrations(set.migrations, name, `${set.namespace}/`));
    }
  }
  return [ledger, ...sets.flat()];
}

function recordMigrations(list, label, prefix) {
  return list.map((m, i) => {
    if (m.version !== i + 1)
      throw new Error(
        `${label}[${i}] 的 version=${m.version}，应为 ${i + 1}（只进不退、连续编号）`,
      );
    const statements = [];
    m.up({
      exec(query) {
        statements.push(query);
        return {
          toArray: () => [],
          one: () => {
            throw new Error(
              `迁移 v${m.version} 在 up() 里读了数据，schema-docs 只能重放纯 DDL / DML`,
            );
          },
        };
      },
    });
    return {
      name: `${prefix}v${m.version}`,
      id: `${prefix}${m.version}`,
      sql: statements.join(";\n"),
      statements,
    };
  });
}

export function digestOf(migrations) {
  const hash = createHash("sha256");
  for (const m of migrations) hash.update(`${m.name}\0${m.sql}\0`);
  return `sha256:${hash.digest("hex").slice(0, 16)}`;
}

export async function extractSchema(root, store) {
  const migrations = await listMigrations(root, store);
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const firstSeen = new Map(); // "table" | "table.column" → 迁移 id
  for (const m of migrations) {
    try {
      for (const statement of m.statements) db.exec(statement);
    } catch (error) {
      throw new Error(`迁移 ${m.name} 在 SQLite ${sqliteVersion(db)} 上执行失败：${error.message}`);
    }
    for (const { name } of userTables(db)) {
      if (!firstSeen.has(name)) firstSeen.set(name, m.id);
      for (const col of db.prepare(`PRAGMA table_xinfo(${q(name)})`).all()) {
        const key = `${name}.${col.name}`;
        if (!firstSeen.has(key)) firstSeen.set(key, m.id);
      }
    }
  }

  const tables = userTables(db).map(({ name, sql }) => {
    const parsed = parseCreateTable(sql);
    const fks = db.prepare(`PRAGMA foreign_key_list(${q(name)})`).all();
    const indexes = db
      .prepare(`PRAGMA index_list(${q(name)})`)
      .all()
      .map((idx) => {
        const cols = db
          .prepare(`PRAGMA index_xinfo(${q(idx.name)})`)
          .all()
          .filter((c) => c.key === 1)
          .map((c) => (c.name ?? "<expr>") + (c.desc ? " DESC" : ""));
        const row = db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(idx.name);
        const where = row?.sql?.match(/\bWHERE\b([\s\S]*)$/i)?.[1]?.trim() ?? null;
        return {
          name: idx.name.startsWith("sqlite_autoindex") ? null : idx.name,
          origin:
            { c: "index", u: "unique-constraint", pk: "primary-key" }[idx.origin] ?? idx.origin,
          unique: idx.unique === 1,
          columns: cols,
          where: where ?? (idx.partial ? "<partial>" : null),
        };
      })
      .filter((idx) => idx.origin !== "primary-key")
      .sort(
        (a, b) =>
          (a.name ?? "").localeCompare(b.name ?? "") ||
          a.columns.join().localeCompare(b.columns.join()),
      );

    const singleUnique = new Set(
      indexes
        .filter((i) => i.unique && i.columns.length === 1 && !i.where)
        .map((i) => i.columns[0]),
    );
    const pkCols = [];
    const columns = db
      .prepare(`PRAGMA table_xinfo(${q(name)})`)
      .all()
      .map((col) => {
        if (col.pk) pkCols[col.pk - 1] = col.name;
        const fk = fks.find((f) => f.from === col.name);
        const def = parsed.columns.get(col.name) ?? { checks: [], comment: null };
        return {
          name: col.name,
          type: col.type || "ANY",
          notNull: col.notnull === 1 || col.pk > 0,
          default: col.dflt_value,
          pk: col.pk > 0,
          unique: singleUnique.has(col.name),
          references: fk
            ? { table: fk.table, column: fk.to ?? null, onDelete: fk.on_delete }
            : null,
          checks: def.checks,
          sqlComment: def.comment,
          introducedIn: firstSeen.get(`${name}.${col.name}`),
        };
      });
    const triggers = db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND tbl_name=? ORDER BY name",
      )
      .all(name)
      .map((t) => ({ name: t.name, sql: t.sql }));
    return {
      name,
      introducedIn: firstSeen.get(name),
      primaryKey: pkCols.filter(Boolean),
      columns,
      checks: parsed.tableChecks,
      indexes,
      triggers,
      withoutRowid: /\)\s*WITHOUT\s+ROWID\s*$/i.test(sql),
    };
  });

  const seed = seedRows(db, tables);
  db.close();
  return {
    store: store.id,
    title: store.title,
    engine: store.engine,
    migrationsDir: store.migrations,
    migrations: migrations.map((m) => ({ id: m.id, file: m.name })),
    digest: digestOf(migrations),
    tables,
    seed,
  };
}

function q(name) {
  return `"${name.replace(/"/g, '""')}"`;
}

function sqliteVersion(db) {
  return db.prepare("SELECT sqlite_version() AS v").get().v;
}

function userTables(db) {
  return db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name",
    )
    .all();
}

// 迁移里预置的行（如单行计数表），只记小表。
function seedRows(db, tables) {
  const out = {};
  const jsonb = db.prepare("SELECT CASE WHEN json_valid(?, 8) THEN json(?) END AS text");
  for (const t of tables) {
    const rows = db.prepare(`SELECT * FROM ${q(t.name)} LIMIT 6`).all();
    if (rows.length > 0 && rows.length <= 5) {
      out[t.name] = rows.map((r) =>
        Object.fromEntries(
          Object.entries(r).map(([column, value]) => [
            column,
            value instanceof Uint8Array ? (jsonb.get(value, value).text ?? value) : value,
          ]),
        ),
      );
    }
  }
  return out;
}

// ── CREATE TABLE 解析：只取 PRAGMA 给不了的东西（列级 CHECK、表级 CHECK、列注释）──

const CONSTRAINT_START = /^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i;

export function parseCreateTable(sql) {
  const open = sql.indexOf("(");
  const close = sql.lastIndexOf(")");
  const body = sql.slice(open + 1, close);
  const segments = splitTopLevel(body);
  const columns = new Map();
  const tableChecks = [];
  let previous = null;
  for (const raw of segments) {
    // 「col TYPE,   -- 注释」：逗号后同行的注释属于上一列
    const lead = raw.match(/^[ \t]*--([^\n]*)/);
    let text = raw;
    if (lead && previous) {
      previous.comment = lead[1].trim();
      text = raw.slice(lead[0].length);
    }
    const ownComments = [...text.matchAll(/--([^\n]*)/g)].map((m) => m[1].trim());
    const clean = stripComments(text).trim();
    if (!clean) continue;
    if (CONSTRAINT_START.test(clean)) {
      if (/^(CONSTRAINT\s+\S+\s+)?CHECK\b/i.test(clean)) tableChecks.push(...extractChecks(clean));
      previous = null;
      continue;
    }
    const name = unquote(clean.match(/^("[^"]+"|`[^`]+`|\[[^\]]+\]|\S+)/)[1]);
    const entry = { checks: extractChecks(clean), comment: ownComments.join(" ") || null };
    columns.set(name, entry);
    previous = entry;
  }
  return { columns, tableChecks };
}

function splitTopLevel(body) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "-" && body[i + 1] === "-") {
      const nl = body.indexOf("\n", i);
      i = nl === -1 ? body.length : nl;
      continue;
    }
    if (ch === "/" && body[i + 1] === "*") {
      const end = body.indexOf("*/", i + 2);
      i = end === -1 ? body.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = body.indexOf(ch, i + 1);
      i = end === -1 ? body.length : end;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  out.push(body.slice(start));
  return out;
}

function stripComments(text) {
  return text.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function unquote(name) {
  return name.replace(/^["`[]|["`\]]$/g, "");
}

function extractChecks(def) {
  const checks = [];
  const re = /\bCHECK\s*\(/gi;
  while (re.exec(def)) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < def.length && depth > 0; i++) {
      if (def[i] === "(") depth++;
      else if (def[i] === ")") depth--;
      else if (def[i] === "'") i = def.indexOf("'", i + 1);
    }
    checks.push(
      def
        .slice(re.lastIndex, i - 1)
        .replace(/\s+/g, " ")
        .trim(),
    );
    re.lastIndex = i;
  }
  return checks;
}

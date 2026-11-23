#!/usr/bin/env node
// 数据字典登记探针（SIGLA-1926，docs/data/CONVENTIONS.md 约定 12：每个存储必须有数据字典）。
//
// 1. apps/*/wrangler{,.local}.jsonc（含各 env）里声明的每个 D1 / SQLite DO / R2 / KV 绑定，都必须出现在
//    scripts/schema-docs/stores.mjs 的 STORES（有字典）/ PENDING_STORES（待建）/ UNTABULATED_STORES（无表结构）之一。
// 2. STORES 的每一条：docs/data/<id>/ 下 annotations.json · schema.json · <id>.md 齐全；按迁移重新提取的结构
//    与已提交的 schema.json 一致（迁移改了要重新 build）；语义层无缺失 / 悬空且指纹对齐（= `pnpm schema-docs check` 通过）。
// 3. 上面三张表里的每个绑定都在 docs/data/README.md 总览里出现；STORES 的条目还要有字典链接。
import fs from "node:fs";
import path from "node:path";

import { checkAnnotations, diffSchema } from "./schema-docs/check.mjs";
import { extractSchema } from "./schema-docs/extract.mjs";
import {
  bindingNameOf,
  PENDING_STORES,
  resolveStore,
  STORES,
  UNTABULATED_STORES,
} from "./schema-docs/stores.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const README = "docs/data/README.md";
const errors = [];

// ── 1. wrangler 声明的存储绑定 ──

// wrangler.jsonc 是 JSONC（注释 + 尾逗号）：跳过字符串剥注释，再删尾逗号。
function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += ch;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function declaredBindings() {
  const found = new Map(); // 绑定名 → 来源描述
  for (const app of fs.readdirSync(path.join(ROOT, "apps"))) {
    // 本地专用库也必须登记；远端尚未创建的库不能为通过登记闸而提前绑定。
    for (const configName of ["wrangler.jsonc", "wrangler.local.jsonc"]) {
      const file = path.join("apps", app, configName);
      if (!fs.existsSync(path.join(ROOT, file))) continue;
      const config = parseJsonc(fs.readFileSync(path.join(ROOT, file), "utf8"));
      const sqliteClasses = new Set([
        ...(config.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []),
        // 改名的 DO 仍是同一批 SQLite 实例（Wrangler `renamed_classes` 只换类名）：新名字要算作已声明的
        // SQLite 类，否则绑定登记闸会把改名后的 DO 当成「没人声明」（ADR-0281 §7 的 SocialDirectConversation 即此形）。
        ...(config.migrations ?? []).flatMap((m) => (m.renamed_classes ?? []).map((c) => c.to)),
      ]);
      for (const section of [config, ...Object.values(config.env ?? {})]) {
        const add = (name, kind) => found.has(name) || found.set(name, `${file} 的 ${kind}`);
        for (const d of section.d1_databases ?? []) add(d.binding, "D1");
        for (const d of section.durable_objects?.bindings ?? [])
          if (sqliteClasses.has(d.class_name)) add(d.name, `SQLite DO ${d.class_name}`);
        for (const r of section.r2_buckets ?? []) add(r.binding, "R2");
        for (const k of section.kv_namespaces ?? []) add(k.binding, "KV");
      }
    }
  }
  return found;
}

const registered = new Map(Object.entries(STORES).map(([id, s]) => [bindingNameOf(s), id]));
const known = new Set([
  ...registered.keys(),
  ...Object.keys(PENDING_STORES),
  ...Object.keys(UNTABULATED_STORES),
]);
const declared = declaredBindings();
for (const [name, source] of declared)
  if (!known.has(name))
    errors.push(
      `${source} 绑定 ${name} 没有登记：在 scripts/schema-docs/stores.mjs 登记并建字典（schema-docs skill）；` +
        `没有表结构的放 UNTABULATED_STORES 并在 ${README} 写键空间`,
    );
for (const name of known)
  if (!declared.has(name))
    errors.push(
      `stores.mjs 登记了 ${name}，但没有任何 apps/*/wrangler{,.local}.jsonc 声明它（删掉登记或修正绑定名）`,
    );

// ── 2. 已登记字典逐个体检 ──

for (const id of Object.keys(STORES)) {
  const store = resolveStore(id);
  const dir = path.join(ROOT, store.outDir);
  const files = ["annotations.json", "schema.json", `${id}.md`];
  const absent = files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (absent.length) {
    errors.push(
      `${store.outDir}/ 缺 ${absent.join("、")}：pnpm schema-docs scaffold ${id} → 补语义 → build`,
    );
    continue;
  }
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const schema = await extractSchema(ROOT, store);
  const committed = read("schema.json");
  const changes =
    committed.digest === schema.digest ? diffSchema(committed, schema) : ["迁移指纹变了"];
  if (changes.length)
    errors.push(
      `${id}：迁移与已提交的 schema.json 不一致（${changes.join("；")}）→ pnpm schema-docs build ${id}`,
    );
  const r = checkAnnotations(ROOT, schema, read("annotations.json"));
  if (r.missing.length || r.dangling.length || r.stale)
    errors.push(
      `${id}：语义层未通过（缺失 ${r.missing.length} · 悬空 ${r.dangling.length}${r.stale ? " · 指纹未对齐" : ""}）→ pnpm schema-docs check ${id}`,
    );
}

// ── 3. 总览覆盖 ──

const readmePath = path.join(ROOT, README);
if (!fs.existsSync(readmePath)) errors.push(`缺 ${README}（全存储总览）`);
else {
  const readme = fs.readFileSync(readmePath, "utf8");
  for (const name of known)
    if (!readme.includes(`\`${name}\``)) errors.push(`${README} 总览缺存储 \`${name}\``);
  for (const id of Object.keys(STORES))
    if (!readme.includes(`(./${id}/${id}.md)`))
      errors.push(`${README} 缺 ${id} 的字典链接 (./${id}/${id}.md)`);
}

if (errors.length) {
  console.error(`✗ 数据字典登记 ${errors.length} 处问题（docs/data/CONVENTIONS.md 约定 12）：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
process.stdout.write(
  `✓ 数据字典登记：wrangler 声明 ${declared.size} 个存储绑定全部登记；字典 ${Object.keys(STORES).length} 份对齐；` +
    `待建 ${Object.keys(PENDING_STORES).length} 份\n`,
);

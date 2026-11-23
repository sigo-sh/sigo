#!/usr/bin/env node
// 数据字典 CLI。用法：pnpm schema-docs <command> <store>
//   check    <store>  提取结构 → 与已提交 schema.json 比对出变更 → 体检语义层（缺失 / 悬空 / 指纹）。有问题退出码 1
//   scaffold <store>  给缺注解的表 / 字段补 "TODO" 占位（没有 annotations.json 就新建骨架）
//   stamp    <store>  语义层复核完成：把当前迁移指纹写进 reviewedDigest
//   build    <store>  check 通过后写出 schema.json、<store>.md、<store>.html（--force 跳过体检）
//   list              列出已登记的存储
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkAnnotations, diffSchema } from "./check.mjs";
import { extractSchema } from "./extract.mjs";
import { renderHtml } from "./render-html.mjs";
import { renderMarkdown } from "./render-md.mjs";
import { resolveStore, STORES } from "./stores.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [command, id, ...flags] = process.argv.slice(2);

function paths(store) {
  const dir = path.join(ROOT, store.outDir);
  return {
    dir,
    schema: path.join(dir, "schema.json"),
    ann: path.join(dir, "annotations.json"),
    md: path.join(dir, `${store.id}.md`),
    html: path.join(dir, `${store.id}.html`),
  };
}

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
// 按仓库 prettier 配置输出：与 pre-commit 的 lint-staged 格式一致，重跑生成不产生无意义 diff。
async function writeJson(file, value) {
  const prettier = await import("prettier");
  const options = (await prettier.resolveConfig(file)) ?? {};
  fs.writeFileSync(
    file,
    await prettier.format(JSON.stringify(value, null, 2), { ...options, filepath: file }),
  );
}
const rel = (file) => path.relative(ROOT, file);

function report(store, schema, ann, p) {
  const changes = diffSchema(readJson(p.schema), schema);
  console.log(
    `\n■ ${store.title}（${store.id}）  迁移 ${schema.migrations.length} 个 · 表 ${schema.tables.length} 张 · 指纹 ${schema.digest}`,
  );
  console.log(
    changes.length
      ? `\n结构变更（相对已提交的 schema.json）：\n  ${changes.join("\n  ")}`
      : "\n结构变更：无",
  );
  if (!ann) {
    console.log(`\n✗ 没有 ${rel(p.ann)}——先跑 scaffold`);
    return false;
  }
  const r = checkAnnotations(ROOT, schema, ann);
  const section = (title, list) =>
    list.length && console.log(`\n${title}（${list.length}）：\n  ${list.join("\n  ")}`);
  section("✗ 缺失", r.missing);
  section("✗ 悬空引用", r.dangling);
  section("! 提示", r.warnings);
  if (r.stale)
    console.log(
      `\n✗ 语义层未对齐：reviewedDigest=${ann.reviewedDigest || "（空）"}，当前=${schema.digest}。复核注解后跑 stamp`,
    );
  const ok = !r.missing.length && !r.dangling.length && !r.stale;
  console.log(ok ? "\n✓ 语义层完整且已对齐" : "");
  return ok;
}

async function scaffold(store, schema, p) {
  const ann = readJson(p.ann) ?? {
    $schema: "../../../scripts/schema-docs/annotations.schema.json",
    reviewedDigest: "",
    store: {
      oneLiner: "TODO",
      notOwns: "TODO",
      language: `${store.context}/CONTEXT.md`,
      conventions: [],
    },
    modules: [{ id: "core", name: "TODO", color: "blue", question: "TODO" }],
    tables: {},
    aggregates: [],
    writePaths: [],
    relations: [],
    crossStore: [],
    retention: [],
    sensitivity: [],
    stories: [],
    designNotes: [],
  };
  let added = 0;
  for (const t of schema.tables) {
    const a = (ann.tables[t.name] ??= {
      module: ann.modules[0]?.id ?? "TODO",
      zh: "TODO",
      purpose: "TODO",
      columns: {},
    });
    if (!ann.tables[t.name].columns) a.columns = {};
    for (const c of t.columns) {
      if (a.columns[c.name] === undefined) {
        a.columns[c.name] = c.sqlComment ? `TODO（SQL 注释：${c.sqlComment}）` : "TODO";
        added++;
      }
    }
  }
  fs.mkdirSync(p.dir, { recursive: true });
  await writeJson(p.ann, ann);
  console.log(
    `已写 ${rel(p.ann)}：补了 ${added} 个 TODO 字段。表级 / 聚合 / 写路径 / 保留策略仍需按 check 输出逐条补。`,
  );
}

async function main() {
  if (command === "list") {
    for (const [key, s] of Object.entries(STORES))
      console.log(`${key}\t${s.title}\t${s.migrations}`);
    return;
  }
  if (!command || !id) {
    console.log(
      "用法：pnpm schema-docs <check|scaffold|stamp|build> <store>   |   pnpm schema-docs list",
    );
    process.exit(2);
  }
  const store = resolveStore(id);
  const p = paths(store);
  const schema = await extractSchema(ROOT, store);

  if (command === "check") {
    process.exit(report(store, schema, readJson(p.ann), p) ? 0 : 1);
  }
  if (command === "scaffold") return await scaffold(store, schema, p);
  if (command === "stamp") {
    const ann = readJson(p.ann);
    if (!ann) throw new Error(`没有 ${rel(p.ann)}`);
    ann.reviewedDigest = schema.digest;
    await writeJson(p.ann, ann);
    console.log(`reviewedDigest = ${schema.digest}`);
    return;
  }
  if (command === "build") {
    const ann = readJson(p.ann);
    const ok = report(store, schema, ann, p);
    if (!ok && !flags.includes("--force")) {
      console.log("\n未生成：先修完上面的问题（或 --force 带问题生成草稿）");
      process.exit(1);
    }
    fs.mkdirSync(p.dir, { recursive: true });
    await writeJson(p.schema, schema);
    fs.writeFileSync(p.md, renderMarkdown(store, schema, ann));
    fs.writeFileSync(p.html, renderHtml(store, schema, ann));
    console.log(`\n已生成：\n  ${rel(p.schema)}\n  ${rel(p.md)}\n  ${rel(p.html)}`);
    return;
  }
  console.log(`未知命令 ${command}`);
  process.exit(2);
}

await main();

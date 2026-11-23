#!/usr/bin/env node
/**
 * CONTEXT-MAP 覆盖闸。
 *
 * CONTEXT-MAP.md 是词汇表的目录页（ADR-0007 / mattpocock CONTEXT-FORMAT 约定）：它的职责是
 * 「有哪些 context、语言住在哪」。漂移的形态恒为**增删 context 时忘了改 map**——新 context
 * 没被列出（agent 找不到它的语言），或 map 还列着已删的 context（指针悬空）。
 *
 * 闸只查覆盖与链接，不查摘要文字：摘要是 map 自己的一句话浓缩，逐字比对会逼出重复。
 *
 * 用法：node scripts/context-map-coverage.mjs [--self-test]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = path.join(ROOT, "CONTEXT-MAP.md");

/** 磁盘上带 CONTEXT.md 的业务 context 名。 */
function contextsOnDisk(contextsDir) {
  return readdirSync(contextsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(path.join(contextsDir, name, "CONTEXT.md")))
    .sort();
}

/** CONTEXT-MAP.md 里以 `./contexts/<name>/CONTEXT.md` 形式链出的 context 名。 */
function contextsInMap(markdown) {
  return [...markdown.matchAll(/\]\(\.\/contexts\/([^/)]+)\/CONTEXT\.md\)/g)]
    .map((match) => match[1])
    .sort();
}

function diff(onDisk, inMap) {
  return {
    missing: onDisk.filter((name) => !inMap.includes(name)),
    stale: inMap.filter((name) => !onDisk.includes(name)),
  };
}

function selfTest() {
  const cases = [
    { name: "全覆盖", disk: ["a", "b"], map: ["a", "b"], expect: { missing: [], stale: [] } },
    { name: "漏列新 context", disk: ["a", "b"], map: ["a"], expect: { missing: ["b"], stale: [] } },
    {
      name: "残留已删 context",
      disk: ["a"],
      map: ["a", "b"],
      expect: { missing: [], stale: ["b"] },
    },
    {
      name: "解析链接",
      disk: [],
      map: contextsInMap(
        "见 [perps](./contexts/perps/CONTEXT.md) 和 [spot](./contexts/spot/CONTEXT.md)",
      ),
      expect: { missing: [], stale: ["perps", "spot"] },
    },
  ];
  let failed = 0;
  for (const { name, disk, map, expect } of cases) {
    const got = diff(disk, map);
    const ok = JSON.stringify(got) === JSON.stringify(expect);
    if (!ok) failed++;
    console.log(
      `${ok ? "✅" : "❌"} ${name}${ok ? "" : ` — 期望 ${JSON.stringify(expect)}，实得 ${JSON.stringify(got)}`}`,
    );
  }
  if (failed > 0) {
    console.error(`\n${failed} 条 self-test 失败`);
    process.exit(1);
  }
  console.log("\nself-test 全通过");
}

function check() {
  const markdown = readFileSync(MAP, "utf8");
  const onDisk = contextsOnDisk(path.join(ROOT, "contexts"));
  const inMap = contextsInMap(markdown);
  const { missing, stale } = diff(onDisk, inMap);

  if (missing.length > 0) {
    console.error("❌ CONTEXT-MAP.md 漏列了这些 context：");
    for (const name of missing) console.error(`    ${name}  →  contexts/${name}/CONTEXT.md`);
    console.error(
      "\n在 `## Contexts` 下加一行：`- [<name>](./contexts/<name>/CONTEXT.md) — <一句话>`",
    );
  }

  if (stale.length > 0) {
    console.error("❌ CONTEXT-MAP.md 列了磁盘上不存在（或缺 CONTEXT.md）的 context：");
    for (const name of stale) console.error(`    ${name}`);
  }

  if (missing.length > 0 || stale.length > 0) {
    console.error("\n约定见 CONTEXT-MAP.md 头部：它是词汇表目录页，架构现状在 ARCHITECTURE.md。");
    process.exit(1);
  }

  console.log(`✅ CONTEXT-MAP.md 覆盖全部 ${onDisk.length} 个 context`);
}

if (process.argv.includes("--self-test")) selfTest();
else check();

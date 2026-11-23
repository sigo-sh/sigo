#!/usr/bin/env node
/**
 * ADR 编号撞号闸。
 *
 * ADR 号一经提交即不可变（外部 Linear 票 / PR 评论在引它），所以存量 8 组撞号
 * 冻结在下面的 KNOWN 里、不修号；本闸只拦**新增**撞号——并行 session 各自
 * `tail -1` 拿到同一个号是本仓的既有成因。
 *
 * 用法：node scripts/adr-number-collision.mjs [--self-test]
 * 约定见 docs/adr/README.md。
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ADR_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "adr");

// 存量撞号 baseline：只准变小，不准变大。新增撞号即红。
const KNOWN = new Set(["0020", "0031", "0040", "0080", "0085", "0098", "0103", "0107"]);

/** 按四位号分组 ADR 文件名。 */
function groupByNumber(files) {
  const byNumber = new Map();
  for (const file of files) {
    const match = /^(\d{4})-.+\.md$/.exec(file);
    if (!match) continue;
    const number = match[1];
    if (!byNumber.has(number)) byNumber.set(number, []);
    byNumber.get(number).push(file);
  }
  return byNumber;
}

/** 返回撞号的号集合。 */
function collisionsOf(files) {
  return new Set(
    [...groupByNumber(files)].filter(([, group]) => group.length > 1).map(([number]) => number),
  );
}

function selfTest() {
  const cases = [
    { name: "无撞号", files: ["0001-a.md", "0002-b.md"], expect: [] },
    { name: "两份撞号", files: ["0001-a.md", "0001-b.md"], expect: ["0001"] },
    { name: "三份撞号只报一次", files: ["0007-a.md", "0007-b.md", "0007-c.md"], expect: ["0007"] },
    { name: "非 ADR 文件忽略", files: ["README.md", "0001-a.md"], expect: [] },
  ];
  let failed = 0;
  for (const { name, files, expect } of cases) {
    const got = [...collisionsOf(files)].sort();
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
  const byNumber = groupByNumber(readdirSync(ADR_DIR));
  const collisions = [...byNumber].filter(([, group]) => group.length > 1);

  const added = collisions.filter(([number]) => !KNOWN.has(number));
  const gone = [...KNOWN].filter((number) => (byNumber.get(number)?.length ?? 0) < 2);

  if (added.length > 0) {
    console.error("❌ 新增 ADR 编号撞号：\n");
    for (const [number, group] of added) {
      console.error(`  ADR-${number}`);
      for (const file of group.sort()) console.error(`    docs/adr/${file}`);
    }
    console.error("\nADR 号一经提交即不可变。开新 ADR 前先重查最大号：");
    console.error("  ls docs/adr/ | grep -oE '^[0-9]{4}' | sort -n | tail -1");
    console.error("把新增的那份改成未被占用的号（旧的那份不动），约定见 docs/adr/README.md。");
    process.exit(1);
  }

  if (gone.length > 0) {
    console.error(`❌ baseline 有 ${gone.length} 个号已不再撞号：${gone.join(", ")}`);
    console.error(
      "撞号被解决是好事——把这些号从 scripts/adr-number-collision.mjs 的 KNOWN 里删掉，棘轮收紧。",
    );
    process.exit(1);
  }

  console.log(`✅ ADR 编号无新增撞号（存量 baseline ${KNOWN.size} 组，见 docs/adr/README.md）`);
}

if (process.argv.includes("--self-test")) selfTest();
else check();

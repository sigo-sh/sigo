#!/usr/bin/env node
// ci-test-shards-fixtures.mjs — `scripts/ci-test-shards.mjs`（CI test 按包分片）的红绿环（SIG-100）。
//
// 分片计划一旦漏包，被漏的包的测试就再也不在 CI 里跑，而 ci-ok 照绿——这是最要防的退化。所以钉住：
//   1. 每个 test task 恰好进一片（不漏、不重），且发现集 = `turbo run test --dry=json` 的 task 集（真实仓库）；
//   2. 新包没有权重也被收进（按测试文件数估）；
//   3. 装箱确定性（输入顺序打乱 / 重复调用，输出逐字节相同）与 LPT 的具体结果；
//   4. 片数多于包时丢空片、片数非法 / 发现为空时 fail-closed；
//   5. --update 只认真跑过的 task（缓存回放的 HIT 时长是回放耗时，不是测试耗时）。
// 用法：node scripts/ci-test-shards-fixtures.mjs（经根脚本 `ci:test-shards:fixtures` 被 ci-fixtures.mjs 自动发现）
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  discoverTestPackages,
  pack,
  plan,
  toMatrix,
  weigh,
  weightsFromSummary,
  workspaceGlobs,
} from "./ci-test-shards.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const failures = [];
let total = 0;

function record(label, ok, detail = "") {
  total += 1;
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}

function throws(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

/** matrix 里每片的包名（解析 `--filter=<name>`）。 */
function shardPackages(matrix) {
  return matrix.include.map((e) => e.filter.split(" ").map((f) => f.replace(/^--filter=/, "")));
}

/** 「恰好一片」判据：并集 = 期望集，且没有包出现两次。返回问题描述，没问题返回 null。 */
function exactlyOnce(matrix, expected) {
  const seen = new Map();
  for (const names of shardPackages(matrix))
    for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1);
  const dup = [...seen].filter(([, c]) => c > 1).map(([n]) => n);
  const missing = expected.filter((n) => !seen.has(n));
  const extra = [...seen.keys()].filter((n) => !expected.includes(n));
  if (dup.length + missing.length + extra.length === 0) return null;
  return `重复 [${dup}] 漏掉 [${missing}] 多出 [${extra}]`;
}

// ── 判据本身咬得动（阳性对照）：漏包 / 重包的 matrix 必须被判出来 ─────────────
record(
  "判据：漏一个包必须报",
  exactlyOnce({ include: [{ shard: 1, filter: "--filter=a" }] }, ["a", "b"]) !== null,
);
record(
  "判据：一个包进两片必须报",
  exactlyOnce(
    {
      include: [
        { shard: 1, filter: "--filter=a --filter=b" },
        { shard: 2, filter: "--filter=b" },
      ],
    },
    ["a", "b"],
  ) !== null,
);

// ── 发现：临时 workspace ───────────────────────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), "ci-test-shards-"));
try {
  const write = (rel, content) => {
    const file = join(tmp, rel);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  };
  write("pnpm-workspace.yaml", 'packages:\n  - "apps/*"\n  - contexts/*\n\nnode-linker: hoisted\n');
  write("apps/web/package.json", JSON.stringify({ name: "web", scripts: { test: "vitest run" } }));
  write("apps/web/src/a.test.ts", "");
  write("apps/web/src/b.test.tsx", "");
  write("apps/web/node_modules/x/c.test.ts", ""); // 依赖里的不算
  write("apps/docs/package.json", JSON.stringify({ name: "docs", scripts: { build: "x" } })); // 无 test 脚本
  write(
    "contexts/perps/package.json",
    JSON.stringify({ name: "@sigla/perps", scripts: { test: "vitest run" } }),
  );
  write("contexts/perps/src/a.spec.ts", "");
  write(
    "contexts/fresh/package.json",
    JSON.stringify({ name: "@sigla/fresh", scripts: { test: "vitest run" } }),
  );
  for (let i = 0; i < 6; i++) write(`contexts/fresh/src/f${i}.test.ts`, "");

  const found = discoverTestPackages(tmp);
  record(
    "发现：只收有 test 脚本的包，按包名排序",
    JSON.stringify(found.map((p) => p.name)) ===
      JSON.stringify(["@sigla/fresh", "@sigla/perps", "web"]),
    JSON.stringify(found.map((p) => p.name)),
  );
  record(
    "发现：测试文件计数排除 node_modules",
    found.find((p) => p.name === "web")?.testFiles === 2,
    JSON.stringify(found),
  );

  // 新包 @sigla/fresh 无权重：按已知包的「秒 / 文件」估（web 20s / 2 文件 + perps 10s / 1 文件 → 10s/文件 × 6）。
  const { items, bins } = plan({ root: tmp, shards: 2, weights: { web: 20, "@sigla/perps": 10 } });
  const fresh = items.find((i) => i.name === "@sigla/fresh");
  record(
    "新包无权重：被收进并标为估算",
    fresh?.estimated === true && fresh.weight === 60,
    JSON.stringify(fresh),
  );
  const miss = exactlyOnce(toMatrix(bins), ["@sigla/fresh", "@sigla/perps", "web"]);
  record("临时 workspace：每个 test task 恰好进一片", miss === null, miss ?? "");

  // 一个已知权重都没有：每文件 1 秒、至少 1 秒。
  const cold = weigh(found, {});
  record(
    "无任何权重：按文件数估、至少 1 秒",
    JSON.stringify(cold.map((i) => i.weight)) === JSON.stringify([6, 1, 2]),
    JSON.stringify(cold),
  );

  write("pnpm-workspace.yaml", 'packages:\n  - "apps/**"\n');
  record(
    "不支持的 glob 形状：fail-closed",
    throws(() => discoverTestPackages(tmp)),
  );
  write("pnpm-workspace.yaml", "node-linker: hoisted\n");
  record(
    "没有 packages 列表：fail-closed",
    throws(() => discoverTestPackages(tmp)),
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
record(
  "workspaceGlobs：遇到下一个顶层键即停",
  JSON.stringify(workspaceGlobs("packages:\n  - a/*\n  - 'b/*'\ncatalog:\n  - c/*\n")) ===
    JSON.stringify(["a/*", "b/*"]),
);

// ── 装箱 ─────────────────────────────────────────────────────────────────
const sample = [
  { name: "a", weight: 5 },
  { name: "b", weight: 4 },
  { name: "c", weight: 3 },
  { name: "d", weight: 3 },
  { name: "e", weight: 3 },
];
const packed = pack(sample, 2);
// LPT：a5→1；b4→2；c3→2(7)；d3→1(8)；e3→2(10)。同权按包名，平局取序号小的片。
record(
  "LPT：具体结果",
  JSON.stringify(packed) ===
    JSON.stringify([
      { shard: 1, packages: ["a", "d"], load: 8 },
      { shard: 2, packages: ["b", "c", "e"], load: 10 },
    ]),
  JSON.stringify(packed),
);
const reversed = pack([...sample].reverse(), 2);
record(
  "确定性：输入顺序打乱输出不变",
  JSON.stringify(reversed) === JSON.stringify(packed),
  JSON.stringify(reversed),
);
const tied = [
  { name: "y", weight: 1 },
  { name: "x", weight: 1 },
];
record(
  "确定性：同权按包名、平局取序号小的片",
  JSON.stringify(pack(tied, 2).map((b) => b.packages)) === JSON.stringify([["x"], ["y"]]),
);
const sparse = pack([{ name: "only", weight: 9 }], 4);
record(
  "片数多于包：丢空片、片号连续",
  JSON.stringify(sparse) === JSON.stringify([{ shard: 1, packages: ["only"], load: 9 }]),
  JSON.stringify(sparse),
);
for (const bad of [0, -1, 1.5, Number.NaN])
  record(
    `片数非法（${bad}）：fail-closed`,
    throws(() => pack(sample, bad)),
  );
record(
  "matrix 形状：{include:[{shard, filter}]}",
  JSON.stringify(toMatrix(packed)) ===
    JSON.stringify({
      include: [
        { shard: 1, filter: "--filter=a --filter=d" },
        { shard: 2, filter: "--filter=b --filter=c --filter=e" },
      ],
    }),
);

// ── --update 只认真跑过的 task ─────────────────────────────────────────────
const summary = {
  tasks: [
    {
      task: "test",
      package: "web",
      cache: { status: "MISS" },
      execution: { startTime: 0, endTime: 61_400 },
    },
    {
      task: "test",
      package: "cached",
      cache: { status: "HIT" },
      execution: { startTime: 0, endTime: 900 },
    },
    {
      task: "test",
      package: "quick",
      cache: { status: "MISS" },
      execution: { startTime: 0, endTime: 200 },
    },
    {
      task: "transit",
      package: "web",
      cache: { status: "MISS" },
      execution: { startTime: 0, endTime: 5000 },
    },
    { task: "test", package: "notrun", cache: { status: "MISS" } },
  ],
};
record(
  "--update：只取真跑的 test，HIT / 非 test / 没跑到的都不算，至少 1 秒",
  JSON.stringify(weightsFromSummary(summary)) === JSON.stringify({ web: 61, quick: 1 }),
  JSON.stringify(weightsFromSummary(summary)),
);

// ── 真实仓库：每个 test task 恰好进一片，且发现集 = turbo 的 task 集 ───────────
const real = plan({ shards: 2 });
const realNames = real.items.map((i) => i.name);
for (const n of [1, 2, 3, 5]) {
  const m = toMatrix(plan({ shards: n }).bins);
  const problem = exactlyOnce(m, realNames);
  record(`真实仓库 ${n} 片：每个 test task 恰好进一片`, problem === null, problem ?? "");
}
record(
  "真实仓库：重复调用逐字节相同",
  JSON.stringify(toMatrix(plan({ shards: 2 }).bins)) === JSON.stringify(toMatrix(real.bins)),
);
const dry = spawnSync("pnpm", ["exec", "turbo", "run", "test", "--dry=json"], {
  cwd: REPO_ROOT,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
if (dry.status === 0) {
  const turboTasks = JSON.parse(dry.stdout)
    .tasks.filter((t) => t.task === "test" && t.command !== "<NONEXISTENT>")
    .map((t) => t.package)
    .sort();
  record(
    "真实仓库：发现集 = turbo run test --dry=json 的 task 集",
    JSON.stringify(turboTasks) === JSON.stringify([...realNames].sort()),
    `turbo 有而发现没有 [${turboTasks.filter((n) => !realNames.includes(n))}]；发现有而 turbo 没有 [${realNames.filter((n) => !turboTasks.includes(n))}]`,
  );
} else {
  // fixtures job 装过依赖，turbo 必在；跑不起来就是环境坏了，不许静默跳过。
  record(
    "真实仓库：turbo --dry=json 可运行",
    false,
    (dry.stderr || dry.stdout || "").slice(0, 500),
  );
}

if (failures.length > 0) {
  console.error(
    `✗ ci-test-shards-fixtures ${failures.length}/${total} 红：\n  - ${failures.join("\n  - ")}`,
  );
  process.exit(1);
}
console.log(`✓ ci-test-shards-fixtures ${total}/${total} 绿`);

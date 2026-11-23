#!/usr/bin/env node
// ci-test-shards.mjs — CI `test` 的按包分片计划（SIG-100，ADR-0316 §2 / ADR-0334 §1）。
//
// 输出 GitHub Actions matrix：{"include":[{"shard":1,"filter":"--filter=a --filter=b"},…]}，
// `test` job 每片跑 `turbo run test <filter> --concurrency=1 --summarize`。
//
// 为什么按包、不按 vitest `--shard`：turbo 缓存以「包#task」为粒度，把一个包的测试切到几片里，
// 每片的输出都不完整，包级缓存就失效了。按包切，每个 task 的哈希与全量跑完全一致（`--filter` 不进键）。
//
// 同机并发 1 时分片不省墙钟（各片仍串行），收益是缓存 / 重跑粒度（红一片只重跑那一片），
// 并为日后并发 2 与 nightly 共用。片数取舍见 DEFAULT_SHARDS 注释。
//
// - 发现：pnpm-workspace.yaml 的 `<dir>/*` 下有 `scripts.test` 的包 = turbo 的 test task 集合
//   （红绿环用 `turbo run test --dry=json` 交叉核对，见 ci-test-shards-fixtures.mjs）。不依赖 node_modules，
//   test-plan job 不必 pnpm install。
// - 权重：scripts/ci-test-weights.json（包名 → 秒，冷跑实测）。缺失的包按测试文件数 × 已知包的平均「秒 / 文件」估，
//   没有任何已知权重时每文件 1 秒、至少 1 秒——新包不会被漏掉，只是估得粗。
// - 装箱：LPT 贪心（权重降序、同权按包名；放进当前负载最小的片，同负载取序号小的）。输入相同输出逐字节相同。
//
// 用法：
//   node scripts/ci-test-shards.mjs [--shards N]          打印 matrix JSON（stdout），计划表打到 stderr
//   node scripts/ci-test-shards.mjs --update <summary>    用 turbo run summary（--summarize 产物）里真跑过的
//                                                         test task 时长更新权重文件（回放的 HIT 不算）
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "..");
// 片数 2。2026-11-18 实测（SIG-100）：每多一片固定开销 ≈ 45s（job 间空档 ~15s + Set up / checkout / pnpm install ~30s），
// test-plan 本身再 ~30s；同机并发 1 下分片不省墙钟，收益是：
//   - 冷跑全量 50 分钟（单 job 实测最长 52 分钟）已贴着当时 ci.yml test 的 60 分钟超时（test 现只在 nightly.yml 跑），两片各 ~25 分钟；
//   - 红一片只重跑那一片（~25 分钟而不是 50）。
// 3 片再多 ~45s，两条收益都不再明显变好。并发提到 2 后两片可并行，届时重估（docs/agents/ci-runner.md）。
export const DEFAULT_SHARDS = 2;
const WEIGHTS_FILE = "scripts/ci-test-weights.json";
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".turbo",
  ".wrangler",
  ".expo",
  "ios",
  "android",
]);

/** pnpm-workspace.yaml 的 `packages:` 列表（只支持本仓在用的 `<dir>/*` 形状，其余形状直接报错，免得静默漏包）。 */
export function workspaceGlobs(yaml) {
  const globs = [];
  let inPackages = false;
  for (const line of yaml.split("\n")) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const m = line.match(/^\s+-\s+["']?([^"'#\s]+)["']?\s*$/);
    if (m) globs.push(m[1]);
    else if (/^\S/.test(line)) break;
  }
  for (const g of globs)
    if (!/^[\w.-]+\/\*$/.test(g))
      throw new Error(`pnpm-workspace.yaml 出现不支持的包 glob「${g}」（只支持 <dir>/*）`);
  if (globs.length === 0) throw new Error("pnpm-workspace.yaml 没解析出任何 packages glob");
  return globs;
}

function countTestFiles(dir) {
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith("."))
        n += countTestFiles(join(dir, entry.name));
    } else if (TEST_FILE.test(entry.name)) n += 1;
  }
  return n;
}

/** 有 test 脚本的 workspace 包：[{ name, dir, testFiles }]，按包名排序。 */
export function discoverTestPackages(root = REPO_ROOT) {
  const globs = workspaceGlobs(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"));
  const packages = [];
  for (const glob of globs) {
    const parent = join(root, glob.slice(0, -2));
    let children;
    try {
      children = readdirSync(parent);
    } catch {
      continue;
    }
    for (const child of children) {
      const dir = join(parent, child);
      let pkg;
      try {
        if (!statSync(dir).isDirectory()) continue;
        pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      } catch {
        continue;
      }
      if (typeof pkg.scripts?.test !== "string" || !pkg.name) continue;
      packages.push({
        name: pkg.name,
        dir: `${glob.slice(0, -2)}/${child}`,
        testFiles: countTestFiles(dir),
      });
    }
  }
  return packages.sort((a, b) => byName(a.name, b.name));
}

/** 给每个包定权重：有实测用实测，没有按测试文件数估。返回 [{ name, weight, estimated }]。 */
export function weigh(packages, weights) {
  let knownSecs = 0;
  let knownFiles = 0;
  for (const p of packages)
    if (Number.isFinite(weights[p.name])) {
      knownSecs += weights[p.name];
      knownFiles += p.testFiles;
    }
  const perFile = knownFiles > 0 ? knownSecs / knownFiles : 1;
  return packages.map((p) =>
    Number.isFinite(weights[p.name])
      ? { name: p.name, weight: weights[p.name], estimated: false }
      : { name: p.name, weight: Math.max(1, Math.round(p.testFiles * perFile)), estimated: true },
  );
}

/** LPT 贪心装箱。返回 [{ shard, packages: [name], load }]，丢掉空片；items 为空时返回 []。 */
export function pack(items, shards) {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`片数须为正整数，收到 ${shards}`);
  const sorted = [...items].sort((a, b) => b.weight - a.weight || byName(a.name, b.name));
  const bins = Array.from({ length: shards }, (_, i) => ({ shard: i + 1, packages: [], load: 0 }));
  for (const item of sorted) {
    let target = bins[0];
    for (const bin of bins) if (bin.load < target.load) target = bin;
    target.packages.push(item.name);
    target.load += item.weight;
  }
  return bins
    .filter((b) => b.packages.length > 0)
    .map((b, i) => ({ shard: i + 1, packages: [...b.packages].sort(), load: b.load }));
}

export function toMatrix(bins) {
  return {
    include: bins.map((b) => ({
      shard: b.shard,
      filter: b.packages.map((n) => `--filter=${n}`).join(" "),
    })),
  };
}

/** turbo run summary → { 包名: 秒 }，只取真跑过（非 HIT）且有起止时间的 `<pkg>#test`。 */
export function weightsFromSummary(summary) {
  const out = {};
  for (const t of summary.tasks ?? []) {
    if (t.task !== "test" || t.command === "<NONEXISTENT>") continue;
    if (t.cache?.status === "HIT") continue;
    const { startTime, endTime } = t.execution ?? {};
    if (typeof startTime !== "number" || typeof endTime !== "number") continue;
    out[t.package] = Math.max(1, Math.round((endTime - startTime) / 1000));
  }
  return out;
}

function sortedObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => byName(a, b)));
}

function readWeights(root) {
  try {
    return JSON.parse(readFileSync(join(root, WEIGHTS_FILE), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

export function plan({ root = REPO_ROOT, shards = DEFAULT_SHARDS, weights } = {}) {
  const packages = discoverTestPackages(root);
  if (packages.length === 0)
    throw new Error("一个有 test 脚本的 workspace 包都没发现（发现规则失灵？）");
  const items = weigh(packages, weights ?? readWeights(root));
  return { items, bins: pack(items, shards) };
}

function main(argv) {
  const updateAt = argv.indexOf("--update");
  if (updateAt !== -1) {
    const file = argv[updateAt + 1];
    if (!file) throw new Error("--update 须跟 turbo run summary 路径");
    const fresh = weightsFromSummary(JSON.parse(readFileSync(file, "utf8")));
    if (Object.keys(fresh).length === 0)
      throw new Error(`${file} 里没有真跑过的 test task（全是缓存回放？）`);
    const known = new Set(discoverTestPackages(REPO_ROOT).map((p) => p.name));
    // 已删除的包顺手清掉，权重表不留过期条目。
    const merged = Object.fromEntries(
      Object.entries({ ...readWeights(REPO_ROOT), ...fresh }).filter(([name]) => known.has(name)),
    );
    writeFileSync(
      join(REPO_ROOT, WEIGHTS_FILE),
      `${JSON.stringify(sortedObject(merged), null, 2)}\n`,
    );
    console.error(`✓ 已更新 ${WEIGHTS_FILE}：${Object.keys(fresh).length} 个包的实测时长`);
    return;
  }
  const shardsAt = argv.indexOf("--shards");
  const shards = shardsAt === -1 ? DEFAULT_SHARDS : Number(argv[shardsAt + 1]);
  const { items, bins } = plan({ shards });
  const byName = new Map(items.map((i) => [i.name, i]));
  for (const b of bins)
    console.error(
      `片 ${b.shard}：估 ${b.load}s，${b.packages.length} 个包 — ${b.packages
        .map((n) => `${n}${byName.get(n).estimated ? "(估)" : ""}`)
        .join(" ")}`,
    );
  process.stdout.write(`${JSON.stringify(toMatrix(bins))}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`✗ ci-test-shards：${error.message}`);
    process.exit(1);
  }
}

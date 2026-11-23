#!/usr/bin/env node
// polymarket-contract-gates.mjs
// Polymarket **响应形状**契约闸的运行器（`*Contract.live.test.ts` / `*.live.test.ts`）。
//
// ── 为什么需要一个 runner，而不是直接在 CI 里 `LIVE_X=1 vitest` ───────────────────────
// 因为**网络抖动 ≠ 契约破裂**，而一个会随机变红的 nightly **比没有闸更糟**：它训练所有人忽略
// 红灯。这与 `polymarket-constant-drift.mjs` 头注第 2 条是同一个论证（「拿它红掉一个改 CSS 的 PR
// 会训练大家忽略红灯」），也与 `clobContract.live.test.ts` 里「token id 不写死」的论证同源
// （夹具过期造成的假红 = 最坏的一种红）。
//
// ⇒ 先做**可达性预检**（零依赖、只发最便宜的请求）：任一 host 不可达 → 打日志、**优雅退出 0**，
//    根本不跑 vitest。可达才跑，此时红 = 形状真的变了，值得看。
//
// **诚实边界**：预检覆盖不了「跑到一半上游冒 5xx」。那种情况会红。判据是**连红**——偶发一次
// 当噪音，连着红就是真事。刻意不做自动重试：重试会把「上游正在挂」这个真信号也一起抹掉。
//
// ── 它盯什么（别当重复测试删掉它）───────────────────────────────────────────────────
// e2e 的确定性层把外部端点的响应形状**冻结进了仓库**（`apps/web/e2e/mocks/*`）。冻结的是快照：
// Polymarket 改字段名 → 我们的 mapper 静默兜底成 0/null（那是为「一行的瑕疵不该让整页炸」刻意做的
// 健壮性）→ e2e 拿着我们自己写的夹具照常绿 → **整条测试链没有一层会红**，线上数字全错。
// 本仓被同型问题坑过两次（beta SDK `AssetType` 幽灵导出 d.ts 承诺 js 摇掉；clob 400 不抛异常）。
//
// ⚠️ 与 `polymarket-constant-drift.mjs` **不重叠**：那个盯**常量**（钱包推导 / 合约地址 / BEACON），
// 这个盯**响应形状**（字段还在不在）。两者失败模式不同，判据不同，故是两个探针不是一个。
//
// 跑法：`node scripts/polymarket-contract-gates.mjs`（本地随时可跑）
// 退出码：0 = 契约完好，或网络不可达已跳过；非 0 = **形状真的变了**。
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 预检：每个 host 一个**最便宜**的只读端点（不带参、不产生副作用）。 */
const PROBES = [
  { name: "gamma", url: "https://gamma-api.polymarket.com/events?limit=1" },
  { name: "clob", url: "https://clob.polymarket.com/version" },
  { name: "data-api", url: "https://data-api.polymarket.com/positions?user=0x0&limit=1" },
  { name: "bridge", url: "https://bridge.polymarket.com/supported-assets" },
];

/** 契约闸的 env 门（各测试文件用 `describe.skipIf` 读它）。 */
const LIVE_ENV = {
  LIVE_GAMMA: "1",
  LIVE_POLY_BFF: "1",
  LIVE_CLOB: "1",
  LIVE_DATA_API: "1",
  LIVE_BRIDGE: "1",
};

const PROBE_TIMEOUT_MS = 10_000;

/**
 * 可达 = 请求发得出去且拿回了 HTTP 响应。**任何** HTTP 状态码都算可达（含 4xx/5xx）——
 * 我们要区分的是「网络断了」与「上游还在但形状变了」，而 4xx/5xx 属于后者的判定范围，
 * 该由测试本身去说，不该在预检里被吞掉。
 */
async function reachable({ name, url }) {
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return { name, ok: true, status: res.status };
  } catch (error) {
    return { name, ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

const results = await Promise.all(PROBES.map(reachable));
const unreachable = results.filter((r) => !r.ok);

if (unreachable.length > 0) {
  console.log("⏭  Polymarket 契约闸已跳过——以下 host 不可达（网络抖动 ≠ 契约破裂）：");
  for (const r of unreachable) console.log(`   · ${r.name}: ${r.reason}`);
  console.log("   可达性是跑闸的前提；本次不产生结论。");
  process.exit(0);
}

console.log("✓ 四个 host 均可达，开跑契约闸：");
for (const r of results) console.log(`   · ${r.name} → HTTP ${r.status}`);

const child = spawnSync("pnpm", ["--filter", "@sigla/prediction", "test", "--run", "live.test"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, ...LIVE_ENV },
});

if (child.error) {
  console.error("✗ 无法启动 vitest：", child.error.message);
  process.exit(1);
}

process.exit(child.status ?? 1);

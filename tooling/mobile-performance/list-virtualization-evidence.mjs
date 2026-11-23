// SIGLA-661 收尾入口：把 runs/ 下每一轮的原始逐帧 ndjson 重算成每个（变体 × 场景）的数字，
// 并按变体固定源码归档 / lockfile / bundle 校验和。
//
// 🔒 协议第 3 条：P95 由本入口从**原始毫秒数组**重算，不引用任何中间报告里的聚合值。
// 🔒 协议第 2 条：刷新间隔由每帧当时的 targetTimestamp 推导；一个格子里若出现两种刷新率，
//    照实并列，不合并、不按固定 60/120Hz 折算。
//
// 身份部分对齐 `preserve-baseline.mjs` 的字段，但不复用它：那支入口只接受含 `main.jsbundle`
// 的 native Release .app，而本票的 Release 口径落在 `dev=false / minify=true` 的 production
// bundle 上（PerpMarketsTab 那轮必须吃 9898 的固定时间线，native Release 重定向不了）。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  HITCH_THRESHOLD_MULTIPLE,
  median,
  round,
  sliceTouchWindows,
} from "./analyze-frame-hitches.mjs";

const root = process.argv[2];
const outputPath = process.argv[3];
if (!root || !outputPath)
  throw new Error("用法: node list-virtualization-evidence.mjs <证据根目录> <输出 json>");
const runsDirectory = path.join(root, "runs");
const repository = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
function percentile(sorted, fraction) {
  if (sorted.length === 0) return undefined;
  const rank = Math.ceil(fraction * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)];
}
const cells = new Map();
const variants = new Map();
// 协议第 3 条要覆盖**每个** raw artifact。采集入口当时只把 ndjson 与 hitch 报告写进了 manifest，
// 截图（唯一能证明手势真的推走了列表的东西）漏在外面，这里把整个 runs/ 目录逐文件补齐。
const artifactDigests = [];
const rounds = (await readdir(runsDirectory, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
for (const roundName of rounds) {
  const directory = path.join(runsDirectory, roundName);
  for (const name of (await readdir(directory)).sort()) {
    const file = path.join(directory, name);
    artifactDigests.push({
      path: path.relative(root, file),
      bytes: (await stat(file)).size,
      sha256: digest(await readFile(file)),
    });
  }
  for (const file of (await readdir(directory)).filter((name) => name.endsWith("-touch.ndjson"))) {
    // 变体名自带点（flash-2.0.2），只能按最后一个点切：文件名是 `<变体>.<场景>-touch.ndjson`。
    const base = file.replace("-touch.ndjson", "");
    const separator = base.lastIndexOf(".");
    const variant = base.slice(0, separator);
    const scenario = base.slice(separator + 1);
    const raw = await readFile(path.join(directory, file));
    const manifest = JSON.parse(
      await readFile(path.join(directory, `${variant}.${scenario}-manifest.json`), "utf8"),
    );
    if (!manifest.workingTreeClean)
      throw new Error(`${roundName}/${file} 采集时工作区不干净，该轮作废`);
    if (!variants.has(variant))
      variants.set(variant, {
        variant,
        source: manifest.source,
        perfListSwitch: manifest.perfListSwitch,
        lockSha256: manifest.lockSha256,
        productionBundleSha256: new Set(),
        productionBundleBytes: manifest.productionBundleBytes,
      });
    variants.get(variant).productionBundleSha256.add(manifest.productionBundleSha256);

    const records = raw
      .toString("utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const key = `${variant} ${scenario}`;
    if (!cells.has(key)) cells.set(key, { variant, scenario, rounds: [], windows: [] });
    const cell = cells.get(key);
    cell.rounds.push(roundName);
    // 切窗与 hitch 阈值只在 analyze-frame-hitches.mjs 里定义一次，这里不再复制一份。
    for (const window of sliceTouchWindows(records)) cell.windows.push(window.intervals);
  }
}

const summary = [...cells.values()]
  .map((cell) => {
    const intervals = cell.windows.flat();
    const actual = intervals.map((interval) => interval.actualMs).sort((a, b) => a - b);
    const refreshIntervalMs = [
      ...new Set(cell.windows.map((window) => round(median(window.map((i) => i.expectedMs))))),
    ].sort((a, b) => a - b);
    const isHitch = (interval) => interval.multiple > HITCH_THRESHOLD_MULTIPLE;
    return {
      variant: cell.variant,
      scenario: cell.scenario,
      rounds: cell.rounds.length,
      touchWindows: cell.windows.length,
      frameIntervals: actual.length,
      refreshIntervalMs,
      hitchCount: intervals.filter(isHitch).length,
      hitchedWindows: cell.windows.filter((window) => window.some(isHitch)).length,
      hitchesPerWindow: round(intervals.filter(isHitch).length / cell.windows.length),
      p50FrameIntervalMs: round(percentile(actual, 0.5)),
      p95FrameIntervalMs: round(percentile(actual, 0.95)),
      p99FrameIntervalMs: round(percentile(actual, 0.99)),
      maxFrameIntervalMs: round(actual[actual.length - 1]),
      // Σ max(0, actual/expected − 1)：一轮里总共"丢了几帧的时长"，比 hitch 计数更抗阈值选择。
      lostFrameEquivalent: round(
        intervals.reduce(
          (total, interval) => total + Math.max(0, interval.actualMs / interval.expectedMs - 1),
          0,
        ),
      ),
    };
  })
  .sort(
    (left, right) =>
      left.scenario.localeCompare(right.scenario) || left.variant.localeCompare(right.variant),
  );

// 🔴 采集当轮 manifest 里的 productionBundleSha256 是错的：入口那时手拼 bundle URL，Metro 回的是
// 6KB 的 UnableToResolveError JSON，四个变体还错得一模一样。入口已改成用 9898 manifest 的
// launchAsset URL 原样再取并做体积下限断言；这一轮的真值由 bundle-identity.json 事后按同一 commit 补算。
const bundleIdentity = JSON.parse(await readFile(path.join(root, "bundle-identity.json"), "utf8"));
for (const entry of Object.values(bundleIdentity))
  entry.provenance = "事后按同一 commit 重取，非采集当轮抓取";

const baselines = [];
for (const entry of [...variants.values()].sort((a, b) => a.variant.localeCompare(b.variant))) {
  const archive = path.join(root, `source-${entry.variant}.tar.gz`);
  execFileSync("git", ["archive", "--format=tar.gz", `--output=${archive}`, entry.source], {
    cwd: repository,
  });
  const lock = execFileSync("git", ["show", `${entry.source}:pnpm-lock.yaml`], {
    cwd: repository,
    maxBuffer: 32 * 1024 * 1024,
  });
  // 变体开关行从 commit 里现取，而不是信 manifest 的抄录（早期版本的选择器把注释行也算进去了）。
  // 变体开关只存在于 SIGLA-661 的 spike 分支；develop 产出的证据里没有，照记 undefined。
  let switchLine;
  try {
    switchLine = execFileSync(
      "git",
      ["show", `${entry.source}:apps/mobile/src/ui/perf-list/PerfList.tsx`],
      { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    )
      .split("\n")
      .find((line) => line.startsWith("export {"));
  } catch {
    switchLine = undefined;
  }
  baselines.push({
    variant: entry.variant,
    source: entry.source,
    perfListSwitch: switchLine,
    sourceArchive: path.relative(root, archive),
    sourceArchiveSha256: digest(await readFile(archive)),
    lockSha256FromManifest: entry.lockSha256,
    lockSha256FromCommit: digest(lock),
    productionBundle: bundleIdentity[entry.variant],
  });
}

// 输入规模：滚的到底是多少行。vault 走真实网络会随协议增长漂，故现查并记采集当日的数。
const vaultRows = await fetch("https://stats-data.hyperliquid.xyz/Mainnet/vaults")
  .then((response) => response.json())
  .then((rows) => ({
    total: rows.length,
    // VaultTab 只滤掉 child 关系行，isClosed 的照渲染（FINDINGS §4.3 / §8-19）。
    child: rows.filter((row) => row?.summary?.relationship?.type === "child").length,
    closed: rows.filter((row) => row?.summary?.isClosed).length,
  }))
  // 失败不能伪装成测量值：标 unmeasured，让读的人知道这格没有数。
  .catch((error) => ({ status: "unmeasured", error: String(error) }));
const fixtureUniverse = JSON.parse(
  await readFile(
    path.join(repository, "apps/web/e2e/mocks/recordings/info-metaAndAssetCtxs.json"),
    "utf8",
  ),
)[0].universe;

const report = {
  schemaVersion: 1,
  ticket: "SIGLA-661",
  inputScale: {
    vault: {
      source:
        "https://stats-data.hyperliquid.xyz/Mainnet/vaults（replayBootstrap 不拦，走真实网络）",
      measuredAt: new Date().toISOString(),
      ...vaultRows,
    },
    "perp-markets": {
      source:
        "回放 fixture 的冻结 testnet metadata（apps/web/e2e/mocks/recordings/info-metaAndAssetCtxs.json）",
      rows: fixtureUniverse.length,
      delisted: fixtureUniverse.filter((market) => market.isDelisted).length,
      note: "fixture 的 perpDexs 返回 [null]（仅主 DEX）⇒ 208 行，而 mainnet 全 multiverse 是 518 行（FINDINGS §4.3）。固定时间线换来的确定性，代价是行数只有生产的 40%。",
    },
    preferences: {
      source: "packages/i18n-locales/src/index.ts 的 LOCALES",
      rows: (
        await readFile(path.join(repository, "packages/i18n-locales/src/index.ts"), "utf8")
      ).match(/\{ lang: "/g).length,
    },
  },
  windowMs: 1000,
  hitchThresholdMultiple: HITCH_THRESHOLD_MULTIPLE,
  rounds,
  metrics: {
    hitchCount: `窗口内 actual/expected > ${HITCH_THRESHOLD_MULTIPLE} 的帧间隔数`,
    lostFrameEquivalent: "Σ max(0, actual/expected − 1)，折算成丢了多少帧的时长",
    p95FrameIntervalMs: "由原始毫秒数组重算，不引用中间报告",
  },
  limitation:
    "CADisplayLink 回调间隔是原生主线程帧调度样本，不等同 GPU 实际呈现；simulator 不是真机，" +
    "数字只在同一台 simulator 的 before/after 之间可比，不可跨设备比较、不可当真机基线。",
  bundleCaveat:
    "🔴 四个变体的 bundle 都含全部三个候选：remap 探针屏（app/list-remap-probe.tsx）把它们一起 import，" +
    "expo-router 建路由树时会带上。⇒ 变体间 ~500B 的体积差**不是**装包增量，不得当作包体积证据；" +
    "对滚动计时它是四个变体共同承担的常量偏置，不偏向任何一方。",
  summary,
  baselines,
  artifactDigests,
};
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);

const columns = [
  "scenario",
  "variant",
  "win",
  "frames",
  "hitch",
  "hitch/win",
  "p50",
  "p95",
  "p99",
  "max",
  "lostFrames",
];
process.stdout.write(`${columns.join("\t")}\n`);
for (const row of summary)
  process.stdout.write(
    `${[
      row.scenario,
      row.variant,
      row.touchWindows,
      row.frameIntervals,
      row.hitchCount,
      row.hitchesPerWindow,
      row.p50FrameIntervalMs,
      row.p95FrameIntervalMs,
      row.p99FrameIntervalMs,
      row.maxFrameIntervalMs,
      row.lostFrameEquivalent,
    ].join("\t")}\n`,
  );

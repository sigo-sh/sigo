#!/usr/bin/env node
// 包体预算闸（ADR-0331 §6）：web 交易首屏 gzip JS 体积 + bot 线程模块不进首屏。
//
//   node scripts/arch-bundle-budget.mjs              # 读 apps/web/dist 的产物，对 tooling/bundle-budget.json 判红绿
//   node scripts/arch-bundle-budget.mjs --update     # 把当前实测值写回预算文件（有意变更时，同一 PR 写理由）
//   node scripts/arch-bundle-budget.mjs --self-test  # 红绿环（不需要产物）
//
// 前提：产物由 `SIGLA_BUNDLE_STATS=1` 构建（scripts/build-web-ci.mjs 默认带）——要 `dist/client/.vite/manifest.json`
// 与 `apps/web/.bundle-stats/bundle-stats.json`（chunk → 模块 id，apps/web/scripts/bundle-stats-plugin.mjs；在 dist/ 之外，不发布）。
//
// 「交易首屏」= 应用入口 chunk（isEntry）+ `/trade` 路由的 lazy chunk（`routes/$locale/trade/$.lazy.tsx`）
// 各自的**静态** import 闭包；动态 import（按需加载的图表 / 弹层 / bot 面）不算首屏。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "apps/web/dist");
const STATS_PATH = path.join(ROOT, "apps/web/.bundle-stats/bundle-stats.json");
const BUDGET_PATH = path.join(ROOT, "tooling/bundle-budget.json");

/** 超出记录值多少算红。 */
export const TOLERANCE = 0.03;
/** 交易页 lazy route 的源码路径（manifest 键，相对 apps/web）。 */
export const TRADE_ROUTE_SRC = "src/routes/$locale/trade/$.lazy.tsx";
/**
 * 不许进交易首屏的模块：bot 线程渲染与线程内核。
 * 票面写 `contexts/bot/src/**\/thread/**`；线程 JSX 渲染器按 ADR-0049 住 web 壳的 `platform/bot/thread/`，同样不许进。
 */
export const FORBIDDEN_MODULE =
  /(?:contexts\/bot\/src\/(?:.*\/)?thread\/|apps\/web\/src\/platform\/bot\/thread\/)/;

/**
 * @param {{ manifest: Record<string, any>, stats: { chunks: Record<string, string[]> }, gzipSizeOf: (file: string) => number }} input
 */
export function analyze({ manifest, stats, gzipSizeOf }) {
  const tradeKey = Object.keys(manifest).find((key) => key === TRADE_ROUTE_SRC);
  if (!tradeKey)
    throw new Error(
      `manifest 里没有交易页路由 ${TRADE_ROUTE_SRC}（路由文件改名了？同步 TRADE_ROUTE_SRC）`,
    );
  const roots = [...Object.keys(manifest).filter((key) => manifest[key].isEntry), tradeKey];
  if (roots.length < 2) throw new Error("manifest 里没有应用入口（isEntry）");

  /** @type {Set<string>} */
  const closure = new Set();
  const visit = (key) => {
    if (closure.has(key)) return;
    closure.add(key);
    for (const dep of manifest[key]?.imports ?? []) visit(dep);
  };
  for (const root of roots) visit(root);

  const files = [...closure]
    .map((key) => manifest[key].file)
    .filter((file) => file.endsWith(".js"));
  const gzipBytes = files.reduce((sum, file) => sum + gzipSizeOf(file), 0);
  const offenders = [];
  for (const file of files) {
    for (const id of stats.chunks[file] ?? []) {
      if (FORBIDDEN_MODULE.test(id.split(path.sep).join("/"))) offenders.push({ file, id });
    }
  }
  return { gzipBytes, files, offenders };
}

/** @returns {string[]} 红的原因，空 = 绿 */
export function judge({ gzipBytes, offenders }, budget) {
  const problems = [];
  const limit = Math.floor(budget.tradeFirstScreenGzipBytes * (1 + TOLERANCE));
  if (gzipBytes > limit)
    problems.push(
      `交易首屏 gzip JS ${gzipBytes} B 超出预算 ${budget.tradeFirstScreenGzipBytes} B 的 ${TOLERANCE * 100}%（上限 ${limit} B）。` +
        "有意变更：pnpm arch:bundle-budget --update，并在 PR 描述写理由（ADR-0331 §6）。",
    );
  for (const { file, id } of offenders.slice(0, 10))
    problems.push(
      `交易首屏闭包含 bot 线程模块：${id}（chunk ${file}）——bot 线程只许经 bot 面的 lazy 路由进入。`,
    );
  if (offenders.length > 10) problems.push(`……另有 ${offenders.length - 10} 个 bot 线程模块`);
  return problems;
}

function runSelfTest() {
  const manifest = {
    "src/boot/entry.tsx": { file: "assets/entry.js", isEntry: true, imports: ["_vendor.js"] },
    "_vendor.js": { file: "assets/vendor.js" },
    [TRADE_ROUTE_SRC]: {
      file: "assets/trade.js",
      isDynamicEntry: true,
      imports: ["_vendor.js", "_shared.js"],
    },
    "_shared.js": { file: "assets/shared.js" },
    "src/routes/$locale/bot.lazy.tsx": {
      file: "assets/bot.js",
      isDynamicEntry: true,
      imports: ["_thread.js"],
    },
    "_thread.js": { file: "assets/thread.js" },
  };
  const stats = {
    chunks: {
      "assets/entry.js": ["/r/apps/web/src/boot/entry.tsx"],
      "assets/vendor.js": ["/r/node_modules/react/index.js"],
      "assets/trade.js": ["/r/apps/web/src/pages/trade/TradePage.tsx"],
      "assets/shared.js": ["/r/contexts/bot/src/headless/useBotTab.ts"],
      "assets/thread.js": ["/r/apps/web/src/platform/bot/thread/BotThread.tsx"],
    },
  };
  const sizes = {
    "assets/entry.js": 100,
    "assets/vendor.js": 400,
    "assets/trade.js": 300,
    "assets/shared.js": 200,
    "assets/thread.js": 999,
  };
  const gzipSizeOf = (file) => sizes[file];
  const budget = { tradeFirstScreenGzipBytes: 1000 };
  const failures = [];
  const expect = (name, ok) => {
    if (!ok) failures.push(name);
    console.log(`${ok ? "✓" : "✗"} ${name}`);
  };

  const base = analyze({ manifest, stats, gzipSizeOf });
  expect(
    "闭包 = 入口 + 交易页静态依赖，不含 bot 面 lazy chunk",
    base.gzipBytes === 1000 && !base.files.includes("assets/thread.js"),
  );
  expect("预算内且无线程模块 → 绿", judge(base, budget).length === 0);
  expect("超预算 3% 内 → 绿", judge({ ...base, gzipBytes: 1030 }, budget).length === 0);
  expect("超预算 3% → 红", judge({ ...base, gzipBytes: 1031 }, budget).length === 1);

  // 反证：交易页静态 import 线程模块 → 红
  const polluted = structuredClone(manifest);
  polluted[TRADE_ROUTE_SRC].imports.push("_thread.js");
  const hit = analyze({ manifest: polluted, stats, gzipSizeOf });
  expect(
    "bot 线程模块静态进交易页 → 红",
    judge(hit, { tradeFirstScreenGzipBytes: 1e6 }).some((p) => p.includes("bot 线程模块")),
  );
  // 线程模块经 context 的 headless/thread 进来同样拦
  const viaCtx = structuredClone(stats);
  viaCtx.chunks["assets/shared.js"].push("/r/contexts/bot/src/headless/thread/useThreadModel.ts");
  expect(
    "contexts/bot/src/**/thread/** → 红",
    analyze({ manifest, stats: viaCtx, gzipSizeOf }).offenders.length === 1,
  );
  // 动态 import 不算首屏
  expect("bot 面经动态 import 进入 → 不算首屏", base.offenders.length === 0);
  expect(
    "交易页路由缺失 → 抛错",
    (() => {
      try {
        analyze({ manifest: { a: manifest["src/boot/entry.tsx"] }, stats, gzipSizeOf });
        return false;
      } catch {
        return true;
      }
    })(),
  );
  if (failures.length > 0) {
    console.error(`\n❌ arch:bundle-budget self-test 失败 ${failures.length} 项`);
    process.exit(1);
  }
  console.log("\n✅ arch:bundle-budget self-test 全绿");
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) return runSelfTest();
  const manifestPath = path.join(DIST, "client/.vite/manifest.json");
  for (const file of [manifestPath, STATS_PATH])
    if (!fs.existsSync(file)) {
      console.error(
        `❌ 缺 ${path.relative(ROOT, file)}：先 \`node scripts/build-web-ci.mjs\`（SIGLA_BUNDLE_STATS=1 的 web 生产构建）`,
      );
      process.exit(1);
    }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const stats = JSON.parse(fs.readFileSync(STATS_PATH, "utf8"));
  const gzipSizeOf = (file) =>
    zlib.gzipSync(fs.readFileSync(path.join(DIST, "client", file)), { level: 9 }).length;
  const result = analyze({ manifest, stats, gzipSizeOf });
  console.log(`交易首屏：${result.files.length} 个 JS chunk，gzip ${result.gzipBytes} B`);

  if (argv.includes("--update")) {
    fs.writeFileSync(
      BUDGET_PATH,
      `${JSON.stringify({ $comment: "web 交易首屏 gzip JS 预算（ADR-0331 §6）：超出 3% 红；有意变更用 pnpm arch:bundle-budget --update 并在 PR 写理由。", tradeFirstScreenGzipBytes: result.gzipBytes }, null, 2)}\n`,
    );
    console.log(`已写 ${path.relative(ROOT, BUDGET_PATH)}`);
    return;
  }
  const budget = JSON.parse(fs.readFileSync(BUDGET_PATH, "utf8"));
  const problems = judge(result, budget);
  if (problems.length > 0) {
    console.error(`\n❌ arch:bundle-budget\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(
    `✅ arch:bundle-budget（预算 ${budget.tradeFirstScreenGzipBytes} B，±${TOLERANCE * 100}%）`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

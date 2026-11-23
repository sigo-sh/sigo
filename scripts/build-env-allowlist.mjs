#!/usr/bin/env node
// build-env-allowlist.mjs — 构建期 env 双白名单闸。
//
// 背景：一个构建期变量要真正到达产物，必须同时进两份白名单：
//   1. apps/web/vite.config.mts 的 ENV_WHITELIST —— 决定 vite 把它 define 进 bundle
//   2. turbo.json 的 build task `env` —— turbo 2 默认 strict env mode，未声明的变量
//      在进 vite 之前就被从 task 环境里剥掉了（票 01 已用哨兵值红绿双证坐实）
//
// 只加前者、忘了后者 = 构建绿、站点起、功能静默失效。同型 bug 已换皮出现三次
// （POLYMARKET_BUILDER_CODE / CHAIN_RPC_URL_42161 / CHAIN_RPC_URL_421614），失败模式恒为
// 「安静的绿」——本地有 .env.local 兜底所以本地永远看不出来，只在托管构建上暴露。
// 人肉 review 结构性看不见（两份文件、两种格式、改动通常不在同一个 PR），故上机器闸。
//
// 判据是**单向**的：vite 读的变量必须能穿过 turbo。反向（turbo 放行但 vite 不读）不管——
// ASSET_BASE / PRERENDER_PAGES 等由 vite.config 直接读 process.env，不走 ENV_WHITELIST。
//
// **fail-closed**：未在下面豁免名单里显式列出的新变量一律被拦。豁免要写理由。
//
// 用法：node scripts/build-env-allowlist.mjs [--vite=<path>] [--turbo=<path>]
//      （两个 path 参数只给 build-env-allowlist-fixtures.mjs 用，日常不传。）
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ── 豁免名单：已知不需要跨 turbo 的变量，逐条注明理由 ────────────────────────
//
// 判据：这个变量存在「在托管构建（Cloudflare / CI）上被配置」的场景吗？
//   有 → 必须进 turbo `env`，不许豁免（漏了就是静默失效）
//   没有 → 豁免，并写清为什么没有
//
// 下面全部是 edgex 时代继承下来的遗留条目：要么全仓零引用，要么只在 env 白名单里
// 而没有任何读取方（原 winENV 快照随最后一个读取方 useAppPrivySetup 删除，SIGLA-1706）。它们留在 ENV_WHITELIST 里是存量债（CLAUDE.md「发现无关 dead code →
// 报告，不要删」），但塞进 turbo `env` 会白白污染 build 的缓存 key，故豁免。
// ⚠️ 哪天它们真长出消费点，就该从这里搬进 turbo `env`。
const EXEMPT = {
  // —— 原只进 winENV 快照（快照已删），全仓无读取方 ——
  WS_HOST:
    "遗留：原只落 winENV 快照（已删），全仓零读取方（实时数据走 shared-kernel 的 HL transport，不读这个）",
  SYSTEM_NAME: "遗留：原只落 winENV 快照（已删），全仓零读取方",
  HTTP_HEADERS: "遗留：原只落 winENV 快照（已删），全仓零读取方",
  V2: "遗留：原只落 winENV 快照（已删） + 导出 isMainNetV2，该导出全仓零消费点",
  DISABLE_V2: "遗留：原只落 winENV 快照（已删） + 同名导出，该导出全仓零消费点",

  // —— 纯遗留白名单条目，全仓零引用 ——
  "401_RESET": "遗留：全仓零引用",
  FAUCET: "遗留：全仓零引用",
  CCTP_API_BASEURL: "遗留：全仓零引用（.env.example 里那段说明也是存量）",
  WS_HOST_V2: "遗留：全仓零引用",
  V2_API_BASEURL: "遗留：全仓零引用",
  EVENT_API_BASEURL: "遗留：全仓零引用",
  OPT_API_BASEURL: "遗留：全仓零引用",
  MESSAGES_SERVER: "遗留：全仓零引用",
};

function parseArgPath(flag, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  return hit ? resolve(hit.slice(flag.length + 1)) : resolve(ROOT, fallback);
}

const VITE_CONFIG = parseArgPath("--vite", "apps/web/vite.config.mts");
const TURBO_CONFIG = parseArgPath("--turbo", "turbo.json");
const RELEASE_ENV_DIR = parseArgPath("--release-env", "apps/web/release-env");

/**
 * 发布构建变量文件（apps/web/release-env/<network>.json，ADR-0334 §2）里的键：这些值在托管构建上真被配置，
 * 必须穿过 turbo strict env（精确名或 SIGLA_PUBLIC_* 通配），否则同样是「安静的绿」。`$` 开头的是注释键。
 */
function readReleaseEnvKeys(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) =>
      Object.keys(JSON.parse(readFileSync(resolve(dir, f), "utf8")))
        .filter((key) => !key.startsWith("$"))
        .map((key) => ({ file: f, key })),
    );
}

/** 从 vite.config 里抠出 ENV_WHITELIST 的成员名。抠不到 = 响亮失败，不静默放行。 */
function readViteWhitelist(file) {
  const src = readFileSync(file, "utf8");
  const block = src.match(/const ENV_WHITELIST = new Set\(\[([\s\S]*?)\]\)/);
  if (!block) {
    throw new Error(
      `在 ${file} 里找不到 \`const ENV_WHITELIST = new Set([...])\`。` +
        `\n   多半是它被改名/重构了——本闸的真相源失效，必须同步改本脚本，不能放着不管。`,
    );
  }
  // 先去掉行注释：注释里出现的变量名不算白名单成员。
  const body = block[1].replace(/\/\/[^\n]*/g, "");
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

// vite 除了 ENV_WHITELIST 还有第二个入口：`key.startsWith("SIGLA_PUBLIC_")` 前缀约定。
// 它同样是「vite 会读」，但按前缀开口、没有可枚举的名字清单——若只盯 Set，一个
// SIGLA_PUBLIC_FOO 会被 vite define、被 turbo strict 剥掉，而本闸全程绿。那正是本闸要杀的
// 失败模式，且是最危险的 fail-open 形态。故改由 turbo 侧的**通配声明**兜底（turbo `env`
// 支持 `FOO_*`），本闸只断言那条通配声明在场。
const PUBLIC_PREFIX = "SIGLA_PUBLIC_";
const PUBLIC_PREFIX_WILDCARD = `${PUBLIC_PREFIX}*`;

/** vite 里是否还开着前缀入口。开着就必须有对应的 turbo 通配声明。 */
function viteHasPublicPrefixInlet(file) {
  return readFileSync(file, "utf8").includes(`startsWith("${PUBLIC_PREFIX}")`);
}

/** 从 turbo.json 里读 build task 的 env 白名单。 */
function readTurboBuildEnv(file) {
  const json = JSON.parse(readFileSync(file, "utf8"));
  const env = json?.tasks?.build?.env;
  if (!Array.isArray(env)) {
    throw new Error(
      `在 ${file} 里找不到 tasks.build.env 数组。` +
        `\n   turbo 默认 strict env mode，没有这个数组意味着所有构建期变量都会被剥掉。`,
    );
  }
  return env;
}

let viteWhitelist;
let turboEnv;
let publicPrefixInlet;
let releaseEnvKeys;
try {
  releaseEnvKeys = readReleaseEnvKeys(RELEASE_ENV_DIR);
  viteWhitelist = readViteWhitelist(VITE_CONFIG);
  turboEnv = new Set(readTurboBuildEnv(TURBO_CONFIG));
  publicPrefixInlet = viteHasPublicPrefixInlet(VITE_CONFIG);
} catch (e) {
  console.error(`❌ 构建期 env 双白名单闸无法读取真相源：\n\n  ${e.message}\n`);
  process.exit(1);
}

// ── 违规 1：vite 读、turbo 未放行、且不在豁免名单 ──────────────────────────
const missing = viteWhitelist.filter((name) => !turboEnv.has(name) && !(name in EXEMPT));

// ── 违规 2：豁免名单里的条目已不在 vite 白名单（陈旧豁免）──────────────────
// 防豁免名单腐烂：变量删了豁免还留着，下次有人加同名变量就会被静默放行。
const stale = Object.keys(EXEMPT).filter((name) => !viteWhitelist.includes(name));

// ── 违规 3：既豁免又在 turbo 放行（自相矛盾，说明有人补了 turbo 却忘了删豁免）──
const contradictory = Object.keys(EXEMPT).filter((name) => turboEnv.has(name));

// ── 违规 4：vite 的 SIGLA_PUBLIC_ 前缀入口没有对应的 turbo 通配声明 ──────────
// 这条不点名具体变量（前缀入口本就没有名字清单），而是断言那条通配声明在场。
const prefixInletUncovered = publicPrefixInlet && !turboEnv.has(PUBLIC_PREFIX_WILDCARD);

// ── 违规 5：release-env 文件里的发布构建变量不被 turbo 放行 ─────────────────────
const crossesTurbo = (name) =>
  turboEnv.has(name) || (name.startsWith(PUBLIC_PREFIX) && turboEnv.has(PUBLIC_PREFIX_WILDCARD));
const releaseEnvBlocked = releaseEnvKeys.filter(({ key }) => !crossesTurbo(key));

if (
  missing.length > 0 ||
  stale.length > 0 ||
  contradictory.length > 0 ||
  prefixInletUncovered ||
  releaseEnvBlocked.length > 0
) {
  console.error("❌ 构建期 env 双白名单不一致：\n");
  if (missing.length > 0) {
    console.error("  vite 会读、但 turbo 不放行（托管构建上会静默失效）：");
    for (const n of missing) console.error(`    ✗ ${n}`);
    console.error(
      "\n  修法二选一：" +
        "\n    a) 补进 turbo.json 的 tasks.build.env —— 该变量确实要在 Cloudflare/CI 上配置" +
        "\n    b) 加进 scripts/build-env-allowlist.mjs 的 EXEMPT 并写明理由 —— 该变量只在本地 .env 用",
    );
  }
  if (stale.length > 0) {
    console.error("\n  豁免名单里的条目已不在 vite ENV_WHITELIST（陈旧豁免，请删）：");
    for (const n of stale) console.error(`    ✗ ${n}`);
  }
  if (contradictory.length > 0) {
    console.error("\n  既在豁免名单、又在 turbo env（自相矛盾，请从 EXEMPT 里删）：");
    for (const n of contradictory) console.error(`    ✗ ${n}`);
  }
  if (prefixInletUncovered) {
    console.error(
      `\n  vite 开着 ${PUBLIC_PREFIX} 前缀入口，但 turbo env 没有对应的 "${PUBLIC_PREFIX_WILDCARD}" 通配声明：` +
        `\n    ✗ 任何 ${PUBLIC_PREFIX}* 变量都会被 vite define、被 turbo strict 剥掉，且本闸看不见名字` +
        `\n    修法：往 turbo.json 的 tasks.build.env 加 "${PUBLIC_PREFIX_WILDCARD}"`,
    );
  }
  if (releaseEnvBlocked.length > 0) {
    console.error(
      "\n  apps/web/release-env 里的发布构建变量不被 turbo 放行（发布构建上会静默失效）：",
    );
    for (const { file, key } of releaseEnvBlocked) console.error(`    ✗ ${file}: ${key}`);
    console.error("    修法：补进 turbo.json 的 tasks.build.env");
  }
  console.error("");
  process.exit(1);
}

const crossing = viteWhitelist.filter((name) => turboEnv.has(name));
console.log(
  `✅ 构建期 env 双白名单一致（含 ${PUBLIC_PREFIX_WILDCARD} 前缀入口）：` +
    `vite ENV_WHITELIST ${viteWhitelist.length} 项 = ` +
    `跨 turbo ${crossing.length} 项 + 豁免 ${Object.keys(EXEMPT).length} 项。`,
);

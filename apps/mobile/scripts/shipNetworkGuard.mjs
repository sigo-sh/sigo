#!/usr/bin/env node
/* eslint-disable no-console -- Node 出包闸脚本，console 即输出手段 */
/**
 * submit 前的网络核对闸（ship-testflight 步骤 3）。
 *
 * 为什么需要它：`eas build --local` 会把 `[READ_EAS_JSON]`（eas.json 全文）打进日志，
 * 而 `production-testnet` extends `production` ⇒ 日志里 `"EXPO_PUBLIC_HL_NETWORK"` 同时有
 * mainnet 与 testnet 两行。裸 grep 全文件给不出真值，只能靠「取第一个匹配」蒙 —— 正是
 * SIGLA-712 那类串网事故的形状。权威位置只有构建 job 的 `builderEnvironment.env`。
 *
 * 三条断言：
 *   ① 日志里 `builderEnvironment.env.EXPO_PUBLIC_HL_NETWORK` === --network
 *      （恰好一个 builderEnvironment 块；0 个或多个都 fail-closed）
 *   ② ipa 不早于本次构建日志（防把上一次的产物提交上去）
 *   ③ bundle 里该网的 origin 常量对齐全（只防常量表被改坏；两网 origin 都是常量表的一部分、
 *      恒在 bundle 里，故这一步判不出「打的是哪个网」——判网只认 ①）
 *
 * 用法：
 *   node scripts/shipNetworkGuard.mjs --log /tmp/eas-build.log --ipa build-xxx.ipa --network testnet
 *   （--ipa 省略则取 build-*.ipa 里最新的那个）
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, "..");

/** 该网络必须在 bundle 常量表里出现的 origin（`src/platform/api/siglaOrigins.ts`）。 */
export const NETWORK_ORIGINS = Object.freeze({
  testnet: Object.freeze(["https://api.testnet.sigla.pro", "https://bot.testnet.sigla.pro"]),
  mainnet: Object.freeze(["https://api.sigla.pro", "https://bot.sigla.pro"]),
});

/** ipa 小于这个体积说明产物残缺（正常包 ~45 MB）。 */
const MIN_IPA_BYTES = 10 * 1024 * 1024;

/**
 * 从构建日志里取出本次构建 job 的 env。
 *
 * 只认 `"builderEnvironment": { "env": { … } }` 这一处：eas.json 全文（`[READ_EAS_JSON]`）
 * 不含这个键，故两网都不会误命中。块数不是恰好 1 就 fail-closed —— 宁可让大佬重跑一次核对，
 * 也不要在真值不明时放行。
 *
 * @param {string} logText
 * @returns {{ ok: true, env: Record<string, string> } | { ok: false, reason: string }}
 */
export function parseBuilderEnv(logText) {
  const blocks = [...logText.matchAll(/"builderEnvironment"\s*:\s*\{/g)];
  if (blocks.length === 0) {
    return {
      ok: false,
      reason:
        '日志里找不到 "builderEnvironment" 块 —— 这不是一份完整的 eas build --local 日志' +
        "（构建早期失败 / 工具链日志被截断）。",
    };
  }
  if (blocks.length > 1) {
    return {
      ok: false,
      reason: `日志里有 ${blocks.length} 个 "builderEnvironment" 块，无法判定哪个属于本次构建。`,
    };
  }

  const lastBlock = blocks[0];
  const after = logText.slice((lastBlock.index ?? 0) + lastBlock[0].length);
  const envBlock = /"env"\s*:\s*\{([^{}]*)\}/.exec(after);
  if (!envBlock) {
    return { ok: false, reason: '"builderEnvironment" 块里没有可解析的 "env" 对象。' };
  }

  /** @type {Record<string, string>} */
  const env = {};
  for (const [, key, value] of envBlock[1].matchAll(/"([A-Za-z0-9_]+)"\s*:\s*"([^"]*)"/g)) {
    env[key] = value;
  }
  if (Object.keys(env).length === 0) {
    return { ok: false, reason: '"builderEnvironment.env" 是空对象。' };
  }
  return { ok: true, env };
}

/**
 * 断言①：日志解析出的网络 = 期望网络。
 *
 * @param {string} logText
 * @param {string} network
 * @returns {string[]} 问题清单（空 = 通过）
 */
export function checkLogNetwork(logText, network) {
  const parsed = parseBuilderEnv(logText);
  if (!parsed.ok) return [parsed.reason];

  const actual = parsed.env.EXPO_PUBLIC_HL_NETWORK;
  if (actual === undefined) {
    return [
      '构建 job env 里没有 EXPO_PUBLIC_HL_NETWORK —— profile 的 "env" 块漏了它，' +
        "产物启动即抛（bootstrap 的 fail-fast）。",
    ];
  }
  if (actual !== network) {
    return [
      `构建 job env 的 EXPO_PUBLIC_HL_NETWORK 是 "${actual}"，期望 "${network}" —— ` +
        "别提交，回步骤 0 核 profile。",
    ];
  }
  return [];
}

/**
 * 断言③：bundle 里该网的 origin 常量对齐全。
 *
 * @param {readonly string[]} foundOrigins
 * @param {string} network
 * @returns {string[]}
 */
export function checkOriginTable(foundOrigins, network) {
  const expected = NETWORK_ORIGINS[network];
  if (!expected) return [`未知网络 "${network}"。`];
  const missing = expected.filter((origin) => !foundOrigins.includes(origin));
  if (missing.length === 0) return [];
  return [
    `bundle 的 origin 常量表缺 ${missing.join(" / ")} —— ` +
      "src/platform/api/siglaOrigins.ts 可能被改坏或打包出错 commit。",
  ];
}

/**
 * 断言②：ipa 不早于本次构建日志（防提交上一次的产物）。
 *
 * @param {{ ipaBirthtimeMs: number, logBirthtimeMs: number }} input
 * @returns {string[]}
 */
export function checkIpaFreshness({ ipaBirthtimeMs, logBirthtimeMs }) {
  // 1 s 容差：同一次构建里两个文件的创建时间可能落在同一个 tick 附近
  if (ipaBirthtimeMs + 1000 < logBirthtimeMs) {
    return [
      "ipa 的创建时间早于本次构建日志 —— 拿到的很可能不是这一次的产物（`ls -t build-*.ipa` 取最新）。",
    ];
  }
  return [];
}

/**
 * 从 bundle 文本里取出去重排序后的 sigla origin 字面量。
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractOrigins(text) {
  const found = [...text.matchAll(/https:\/\/(?:api|bot)(?:\.testnet)?\.sigla\.pro/g)].map(
    ([origin]) => origin,
  );
  return [...new Set(found)].sort();
}

// 从 ipa 里抽出 jsbundle 文本（unzip -p 解 Payload 下的 main.jsbundle）
export function readBundleText(ipaPath) {
  const result = spawnSync("unzip", ["-p", ipaPath, "Payload/*/main.jsbundle"], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.status !== 0) {
    return {
      ok: false,
      reason: `读不出 ipa 里的 main.jsbundle（unzip 退出码 ${String(result.status)}）：${(result.stderr || "").trim().split("\n").pop() ?? ""}`,
    };
  }
  return { ok: true, text: result.stdout ?? "" };
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ log: string | null, ipa: string | null, network: string | null }} */
  const out = { log: null, ipa: null, network: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if ((arg === "--log" || arg === "--ipa" || arg === "--network") && next !== undefined) {
      out[arg.slice(2)] = next;
      i += 1;
    }
  }
  return out;
}

function latestIpa() {
  const ipas = readdirSync(mobileRoot)
    .filter((name) => /^build-.*\.ipa$/.test(name))
    .map((name) => ({ name, mtimeMs: statSync(join(mobileRoot, name)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return ipas.length > 0 ? join(mobileRoot, ipas[0].name) : null;
}

function main(argv) {
  const args = parseArgs(argv);
  /** @type {string[]} */
  const problems = [];

  if (!args.network) {
    console.error("✖ 缺 --network。必须是 mainnet 或 testnet（= ship-testflight 的参数，不猜）。");
    process.exit(1);
  }
  if (!(args.network in NETWORK_ORIGINS)) {
    console.error(`✖ 未知 --network "${args.network}"。允许：mainnet | testnet。`);
    process.exit(1);
  }
  const network = args.network;

  if (!args.log) {
    console.error("✖ 缺 --log（eas build --local 的日志路径，步骤 3 落的那份）。");
    process.exit(1);
  }
  const logPath = resolve(args.log);
  let logText;
  try {
    logText = readFileSync(logPath, "utf8");
  } catch (error) {
    console.error(`✖ 读不到日志 ${logPath}：${String(error)}`);
    process.exit(1);
  }

  problems.push(...checkLogNetwork(logText, network));

  /** @type {string[]} */
  let foundOrigins = [];
  const ipaPath = args.ipa ? resolve(args.ipa) : latestIpa();
  if (!ipaPath) {
    problems.push("找不到任何 build-*.ipa —— 出包那一步没成功。");
  } else {
    let ipaStat;
    try {
      ipaStat = statSync(ipaPath);
    } catch (error) {
      problems.push(`读不到 ipa ${ipaPath}：${String(error)}`);
      ipaStat = null;
    }

    if (ipaStat) {
      if (ipaStat.size < MIN_IPA_BYTES) {
        problems.push(`ipa 只有 ${(ipaStat.size / 1024 / 1024).toFixed(1)} MB，产物残缺。`);
      }
      problems.push(
        ...checkIpaFreshness({
          ipaBirthtimeMs: ipaStat.birthtimeMs,
          logBirthtimeMs: statSync(logPath).birthtimeMs,
        }),
      );

      const bundle = readBundleText(ipaPath);
      if (!bundle.ok) {
        problems.push(bundle.reason);
      } else if (bundle.text.length === 0) {
        problems.push("ipa 里的 main.jsbundle 是空的 —— 打包阶段没写出 bundle。");
      } else {
        foundOrigins = extractOrigins(bundle.text);
        problems.push(...checkOriginTable(foundOrigins, network));
      }
    }
  }

  if (problems.length > 0) {
    console.error("✖ 出包网络核对未通过：");
    for (const problem of problems) console.error(`  · ${problem}`);
    process.exit(1);
  }

  const parsed = parseBuilderEnv(logText);
  console.log(`✔ 出包网络核对通过：${network}`);
  console.log(`  job env        ${JSON.stringify(parsed.ok ? parsed.env : {})}`);
  console.log(`  ipa            ${ipaPath}`);
  console.log(`  origin 常量表  ${foundOrigins.join(" · ")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
/* eslint-enable no-console -- 配对文件头 disable */

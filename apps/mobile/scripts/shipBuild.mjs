#!/usr/bin/env node
/* eslint-disable no-console -- Node 出包脚本，console 即输出手段 */
/**
 * ship-testflight 步骤 3 的唯一入口：本地出 iOS production 包 + 出包后网络闸。
 *
 *   pnpm ship:build testnet                  # 日常：非交互出包
 *   pnpm ship:build testnet --interactive    # 新 bundle 首次建凭证（需真 TTY，见 skill references/first-credentials.md）
 *
 * 它替人记住的东西（每条都烧过一轮构建）：
 *  - `EXPO_PUBLIC_HL_NETWORK` 带进 shell：eas build 读 metro config 那步拿不到 profile env，
 *    `app.config.ts` 缺它就抛（SIGLA-2411 起）。值与 profile 一致，profile 仍压过 shell。
 *  - `EXPO_ASC_*` + `EXPO_APPLE_TEAM_*`：eas 用 ASC API Key 向 Apple 认证（不用 Apple ID）；
 *    不给 team type 时交互模式的选择题默认 Enterprise ⇒ Apple 403。
 *  - ascAppId 占位在出包前拦（否则烧完 20 分钟才在 submit 被拒）。
 *  - 清 metro 缓存（SIGLA-712 串网）、`npm_config_cache`（root 拥有的 ~/.npm EACCES）。
 *  - 成功只认日志 `Build successful`，随后跑 shipNetworkGuard。
 *  - Sentry（ADR-0317，SIG-57）：`SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT` 带进 shell，Sentry Expo 插件的
 *    Xcode build phase 才能上传 JS source map 与 dSYM。testnet 缺 token 只警告、不拦出包，此时置
 *    `SENTRY_DISABLE_AUTO_UPLOAD=true`，否则 Release 的 build phase 会因 sentry-cli 没凭证而把整次构建判红。
 *    mainnet fail-closed（SIG-60）：缺 token、profile 没有 DSN、或 profile 开着 `SENTRY_ALLOW_FAILURE` 都在出包前拦下。
 *  - 发布版本表（ADR-0319 §6 / ADR-0368）：版本号默认复用——用 `app.json` 现值出包，同网同版本可连发多包；
 *    显式 `--version x.y.z` 才升版（写 app.json → 重算 OTA fingerprint 基线 → 自动提交这两个文件）
 *    （原生面变了 fingerprint 闸会拦 OTA，那时必须升）。出包成功后往 `packages/client-version/releases.json`
 *    追加一条（版本 / 日期 / HEAD sha / 网络）——契约兼容闸与 `policy.json` 的支持窗口都读这份表。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { mainnetSentryBuildProblems } from "@sigla/observability/build";

import {
  checkAscAppId,
  MOBILE_ROOT,
  NETWORK_PROFILE,
  readEasJson,
  resolveBuildEnv,
  resolveSubmitIos,
} from "./easJson.mjs";
import { readSentryAuthToken, sentryUploadEnv } from "./sentryEnv.mjs";

/** 开发者账号团队类型（Team 724DYNL74A「zhiyi chen」= 个人账号）。 */
const APPLE_TEAM_TYPE = "INDIVIDUAL";

const SKILL_REF = ".agents/skills/ship-testflight/references/first-credentials.md";

/**
 * 出包子进程的 env（纯函数，供单测）。
 * @param {{ network: string, ios: Record<string, string>, baseEnv: NodeJS.ProcessEnv, sentryAuthToken?: string }} input
 */
export function buildEnv({ network, ios, baseEnv, sentryAuthToken }) {
  return {
    ...baseEnv,
    EXPO_PUBLIC_HL_NETWORK: network,
    EXPO_ASC_API_KEY_PATH: resolve(MOBILE_ROOT, ios.ascApiKeyPath),
    EXPO_ASC_KEY_ID: ios.ascApiKeyId,
    EXPO_ASC_ISSUER_ID: ios.ascApiKeyIssuerId,
    EXPO_APPLE_TEAM_ID: ios.appleTeamId,
    EXPO_APPLE_TEAM_TYPE: APPLE_TEAM_TYPE,
    npm_config_cache: baseEnv.npm_config_cache ?? join(homedir(), ".eas-npm-cache"),
    ...(sentryAuthToken
      ? sentryUploadEnv(baseEnv, sentryAuthToken)
      : { SENTRY_DISABLE_AUTO_UPLOAD: "true" }),
  };
}

/**
 * mainnet 出包的 Sentry 闸（纯函数，供单测）：DSN 取 profile 生效的 env，org 取上传时用的那个。
 * @param {{ network: string, easJson: any, profile: string, baseEnv: NodeJS.ProcessEnv, sentryAuthToken?: string }} input
 */
export function sentryBuildProblems({ network, easJson, profile, baseEnv, sentryAuthToken }) {
  const profileEnv = resolveBuildEnv(easJson, profile);
  return mainnetSentryBuildProblems({
    target: "mobile",
    network,
    dsn: profileEnv.EXPO_PUBLIC_SENTRY_DSN,
    authToken: sentryAuthToken,
    org: sentryUploadEnv(baseEnv, sentryAuthToken ?? "").SENTRY_ORG,
    allowUploadFailure: profileEnv.SENTRY_ALLOW_FAILURE === "true",
  });
}

/**
 * 从构建日志判结果；失败时给出第一条可行动的线索。
 * @param {string} log 去 ANSI 后的日志
 */
export function summarizeLog(log) {
  const buildNumber = log.match(
    /(?:Incremented|Initialized) buildNumber (?:from \S+ )?(?:to|with) (\d+)/,
  )?.[1];
  if (log.includes("Build successful")) return { ok: true, buildNumber };
  let hint = "";
  if (/Credentials are not set up/.test(log)) {
    hint = `新 bundle 还没有 App Store 凭证：按 ${SKILL_REF} 跑一次 --interactive。`;
  } else if (/Apple 403/.test(log)) {
    hint = "Apple 403：团队类型或权限不对，核对 APPLE_TEAM_TYPE 与开发者账号会员资格。";
  } else if (/No space left on device/.test(log)) {
    hint = `磁盘不足：rm -rf "$TMPDIR"/eas-build-local-nodejs 后按 mobile-build-preflight 的清单清理。`;
  } else if (/hermes\.xcframework.*No such file/.test(log)) {
    hint = "瞬时网络问题，重跑即可。";
  }
  const lastError = log
    .split("\n")
    .filter((line) => /error|Error|failed|Failed/.test(line))
    .slice(-3)
    .join("\n");
  return { ok: false, buildNumber, hint, lastError };
}

// eslint-disable-next-line no-control-regex -- 去 ANSI 颜色码必须匹配 ESC 控制字符
const stripAnsi = (text) => text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

/** 本次出包的原生营销版本（`app.json` 的 `expo.version`，eas.json `appVersionSource: remote` 只管 build 号）。 */
export function readAppVersion(appJsonText) {
  const version = JSON.parse(appJsonText)?.expo?.version;
  if (typeof version !== "string") throw new Error("app.json 缺 expo.version");
  return version;
}

/** `--version` 的取值形状（与 `scripts/release/client-release.mjs` 一致：x.y.z，不带预发布后缀）。 */
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** @param {string} version */
export function versionProblems(version) {
  return SEMVER_RE.test(version)
    ? []
    : [`--version 须是 x.y.z（不带预发布后缀），收到 ${JSON.stringify(version)}`];
}

/** 带取值的旗标：解析位置参数时要跳过它们的值（否则 `--version 1.0.3` 的 1.0.3 会被当成网络名）。 */
const VALUE_FLAGS = new Set(["--version"]);

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function positionalArgs(argv) {
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (VALUE_FLAGS.has(argv[i])) {
      i += 1;
      continue;
    }
    if (!argv[i].startsWith("--")) rest.push(argv[i]);
  }
  return rest;
}

/**
 * 显式升版（ADR-0368）：写 app.json → 重算 OTA fingerprint 基线 → 自动提交这两个文件。
 * 出包要求干净树（eas.json `cli.requireCommit`），写文件前先验，避免留半截状态。
 */
function applyVersion(version, network) {
  const dirty = execFileSync("git", ["status", "--porcelain"], {
    cwd: MOBILE_ROOT,
    encoding: "utf8",
  }).trim();
  if (dirty) {
    console.error(
      `✖ 工作树不干净：--version 会替你提交 app.json / ota-fingerprint.baseline.json，先处理这些改动后重跑：\n${dirty}`,
    );
    process.exit(1);
  }
  const appJsonPath = join(MOBILE_ROOT, "app.json");
  const text = readFileSync(appJsonPath, "utf8");
  const next = text.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text) {
    console.error("✖ app.json 里没找到 expo.version 字段");
    process.exit(1);
  }
  writeFileSync(appJsonPath, next);
  const fingerprint = spawnSync("node", ["scripts/otaFingerprintGate.mjs", "--write-baseline"], {
    cwd: MOBILE_ROOT,
    stdio: "inherit",
  });
  if (fingerprint.status !== 0) process.exit(fingerprint.status ?? 1);
  execFileSync("git", ["add", "app.json", "ota-fingerprint.baseline.json"], { cwd: MOBILE_ROOT });
  execFileSync(
    "git",
    ["commit", "-m", `chore(mobile): 版本升 ${version} 出 ${network} TestFlight`],
    { cwd: MOBILE_ROOT, stdio: "inherit" },
  );
  console.log(`✔ 版本升 ${version}：app.json + ota-fingerprint.baseline.json 已提交`);
}

const CLIENT_RELEASE = resolve(MOBILE_ROOT, "../../scripts/release/client-release.mjs");

function clientRelease(args) {
  return spawnSync("node", [CLIENT_RELEASE, ...args], { cwd: MOBILE_ROOT, stdio: "inherit" });
}

function main(argv) {
  const network = positionalArgs(argv)[0];
  const interactive = argv.includes("--interactive");
  const nextVersion = argValue(argv, "--version");
  const profile = NETWORK_PROFILE[network];
  if (!profile) {
    console.error(
      "✖ 用法：pnpm ship:build <mainnet|testnet> [--version x.y.z] [--interactive]（网络必填，不猜）",
    );
    process.exit(1);
  }

  const easJson = readEasJson();
  const ios = resolveSubmitIos(easJson, profile);
  const problems = checkAscAppId(ios);
  if (problems.length > 0) {
    console.error(`✖ ${problems.join("\n  ")}`);
    process.exit(1);
  }

  let appVersion = readAppVersion(readFileSync(join(MOBILE_ROOT, "app.json"), "utf8"));
  if (nextVersion !== undefined) {
    const versionErrors = versionProblems(nextVersion);
    if (versionErrors.length > 0) {
      console.error(`✖ ${versionErrors.join("\n  ")}`);
      process.exit(1);
    }
    if (nextVersion !== appVersion) {
      applyVersion(nextVersion, network);
      appVersion = nextVersion;
    } else {
      console.log(`✔ --version ${nextVersion} 与 app.json 现值相同，不升版`);
    }
  }
  const versionArgs = ["--platform", "ios", "--version", appVersion, "--network", network];

  const preflight = spawnSync("node", ["scripts/mobile-build-preflight.mjs"], {
    cwd: MOBILE_ROOT,
    stdio: "inherit",
  });
  if (preflight.status !== 0) process.exit(preflight.status ?? 1);

  rmSync(join(process.env.TMPDIR || tmpdir(), "metro-cache"), { recursive: true, force: true });

  const logPath = join(process.env.TMPDIR || tmpdir(), `eas-build-${network}.log`);
  const easArgs = ["exec", "eas", "build", "-p", "ios", "--profile", profile, "--local"];
  const sentryAuthToken = readSentryAuthToken(process.env);
  const sentryProblems = sentryBuildProblems({
    network,
    easJson,
    profile,
    baseEnv: process.env,
    sentryAuthToken,
  });
  if (sentryProblems.length > 0) {
    console.error(`✖ mainnet 出包 Sentry 闸（SIG-60）：\n  ${sentryProblems.join("\n  ")}`);
    process.exit(1);
  }
  if (!sentryAuthToken) {
    console.warn(
      "⚠ 没有 Sentry auth token（SENTRY_AUTH_TOKEN 或 ~/.sigla/sentry/auth-token）：本包不上传 source map / dSYM，崩溃栈将无法符号化。",
    );
  }
  const env = buildEnv({ network, ios, baseEnv: process.env, sentryAuthToken });
  console.log(`▶ 出包 ${network}（profile ${profile}）· 日志 ${logPath} · 约 20–30 分钟`);

  // 交互模式要真 TTY：用 macOS `script` 录日志，提示照常显示给人答
  const result = interactive
    ? spawnSync("script", ["-q", logPath, "pnpm", ...easArgs], {
        cwd: MOBILE_ROOT,
        env,
        stdio: "inherit",
      })
    : spawnSync("sh", ["-c", `pnpm ${easArgs.join(" ")} --non-interactive > "${logPath}" 2>&1`], {
        cwd: MOBILE_ROOT,
        env,
        stdio: "inherit",
      });
  if (result.error) throw result.error;

  const summary = summarizeLog(stripAnsi(readFileSync(logPath, "utf8")));
  if (!summary.ok) {
    console.error(`✖ 出包失败（日志 ${logPath}）`);
    if (summary.hint) console.error(`  → ${summary.hint}`);
    if (summary.lastError) console.error(summary.lastError);
    process.exit(1);
  }

  const guard = spawnSync(
    "node",
    ["scripts/shipNetworkGuard.mjs", "--log", logPath, "--network", network],
    {
      cwd: MOBILE_ROOT,
      stdio: "inherit",
    },
  );
  if (guard.status !== 0) process.exit(guard.status ?? 1);

  const sha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: MOBILE_ROOT,
    encoding: "utf8",
  }).trim();
  const appended = clientRelease(["append", ...versionArgs, "--sha", sha]);
  if (appended.status !== 0) process.exit(appended.status ?? 1);
  console.log(
    `✔ 已登记 releases.json（${network} ios ${appVersion}）：同版本可重复出包（ADR-0368），这条抽空随发版提交。`,
  );

  console.log(`✔ build ${summary.buildNumber ?? "?"} 出包完成。提交：`);
  console.log(
    // eas submit 读 app.config.ts 时不加载 .env.local、也不吃 build profile env，网络须内联
    `  EXPO_PUBLIC_HL_NETWORK=${network} pnpm exec eas submit -p ios --profile ${profile} --path <上面 ipa 路径> --non-interactive`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(MOBILE_ROOT, "scripts/shipBuild.mjs")) {
  main(process.argv.slice(2));
}
/* eslint-enable no-console -- 配对文件头 disable */

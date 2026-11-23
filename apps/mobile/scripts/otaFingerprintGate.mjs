#!/usr/bin/env node
/* eslint-disable no-console -- Node 发布脚本，console 即输出手段 */
/**
 * SIGLA-669：`@expo/fingerprint` 当 CI / OTA 推送闸，不当 runtime key。
 *
 * runtimeVersion 走 appVersion（见 app.json + eas.json 注释 / FINDINGS §3.3）：
 * eas-cli #4137 / #3954 命中本仓（named iOS autolink 库全有 + 纯 CNG），fingerprint 作
 * runtime key 会静默零送达。本闸把「原生面变了而 version 没 bump」拦在 OTA 推送前。
 *
 * 用法：
 *   node scripts/otaFingerprintGate.mjs              # 比对 baseline，漂移则 exit 1
 *   node scripts/otaFingerprintGate.mjs --write-baseline  # 写入 / 刷新 baseline
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const MOBILE_ROOT = join(here, "..");
export const BASELINE_PATH = join(MOBILE_ROOT, "ota-fingerprint.baseline.json");

/**
 * @param {string} appJsonRaw
 * @returns {string}
 */
export function readAppVersion(appJsonRaw) {
  const parsed = JSON.parse(appJsonRaw);
  const version = parsed?.expo?.version;
  if (typeof version !== "string" || version.length === 0) {
    throw new Error("app.json 缺少 expo.version");
  }
  return version;
}

/**
 * @param {{ appVersion: string, ios: string, android: string }} baseline
 * @param {{ appVersion: string, ios: string, android: string }} current
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function compareFingerprintBaseline(baseline, current) {
  if (baseline.appVersion !== current.appVersion) {
    return {
      ok: false,
      error:
        `baseline 钉的是 appVersion ${baseline.appVersion}，当前 app.json 是 ${current.appVersion}。` +
        `升营销版本后须先出对应 binary，再跑 \`pnpm --filter mobile ota:fingerprint:write\` 刷新基线。`,
    };
  }
  const drifted = [];
  if (baseline.ios !== current.ios) drifted.push("ios");
  if (baseline.android !== current.android) drifted.push("android");
  if (drifted.length > 0) {
    return {
      ok: false,
      error:
        `原生 fingerprint 相对 baseline 已变（${drifted.join(", ")}），但 expo.version 仍是 ${current.appVersion}。` +
        `runtimeVersion=appVersion 下这会把依赖新原生面的 JS 推给旧 binary → 崩。` +
        `处置：bump app.json version → 出新 binary → \`ota:fingerprint:write\` → 再 OTA。` +
        `（SIGLA-669：fingerprint 是闸，不是 runtime key——eas-cli #4137 / #3954）`,
    };
  }
  return { ok: true };
}

/**
 * @param {"ios" | "android"} platform
 * @param {{ cwd?: string, run?: (cmd: string, args: string[], opts: object) => { status: number | null, stdout: string, stderr: string } }} [opts]
 * @returns {string} fingerprint hash
 */
export function generatePlatformFingerprint(platform, opts = {}) {
  const cwd = opts.cwd ?? MOBILE_ROOT;
  const run =
    opts.run ??
    ((cmd, args, o) => {
      const r = spawnSync(cmd, args, {
        cwd: o.cwd,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
      });
      return {
        status: r.status,
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? "",
      };
    });

  const result = run(
    "pnpm",
    ["exec", "npx", "expo-updates", "fingerprint:generate", "--platform", platform],
    { cwd },
  );
  if (result.status !== 0) {
    throw new Error(
      `fingerprint:generate --platform ${platform} 失败 (exit ${String(result.status)}):\n${result.stderr || result.stdout}`,
    );
  }
  // expo-updates 可能在 JSON 前打 npm warn；从第一个 `{` 起解析。
  const start = result.stdout.indexOf("{");
  if (start < 0) {
    throw new Error(`fingerprint:generate 无 JSON 输出（platform=${platform}）`);
  }
  const json = JSON.parse(result.stdout.slice(start));
  if (typeof json.hash !== "string" || json.hash.length === 0) {
    throw new Error(`fingerprint:generate 缺 hash（platform=${platform}）`);
  }
  return json.hash;
}

/**
 * @param {{ cwd?: string, run?: Function }} [opts]
 */
export function collectCurrentFingerprints(opts = {}) {
  const appJsonRaw = readFileSync(join(opts.cwd ?? MOBILE_ROOT, "app.json"), "utf8");
  const appVersion = readAppVersion(appJsonRaw);
  return {
    appVersion,
    ios: generatePlatformFingerprint("ios", opts),
    android: generatePlatformFingerprint("android", opts),
  };
}

/**
 * @param {{ writeBaseline?: boolean, cwd?: string, run?: Function, baselinePath?: string }} [opts]
 * @returns {{ ok: true, current: object } | { ok: false, error: string }}
 */
export function runOtaFingerprintGate(opts = {}) {
  const baselinePath = opts.baselinePath ?? BASELINE_PATH;
  const current = collectCurrentFingerprints(opts);

  if (opts.writeBaseline) {
    const payload = {
      ...current,
      generatedAt: new Date().toISOString(),
      note: "SIGLA-669：@expo/fingerprint 基线。runtimeVersion 走 appVersion；本文件只作 OTA 推送闸。刷新：pnpm --filter mobile ota:fingerprint:write",
    };
    writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    return { ok: true, current: payload };
  }

  if (!existsSync(baselinePath)) {
    return {
      ok: false,
      error: `缺少 ${baselinePath}。先跑 \`pnpm --filter mobile ota:fingerprint:write\`。`,
    };
  }

  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const compared = compareFingerprintBaseline(
    {
      appVersion: baseline.appVersion,
      ios: baseline.ios,
      android: baseline.android,
    },
    current,
  );
  if (!compared.ok) return compared;
  return { ok: true, current };
}

function main(argv) {
  const writeBaseline = argv.includes("--write-baseline");
  try {
    const result = runOtaFingerprintGate({ writeBaseline });
    if (!result.ok) {
      console.error(`✗ OTA fingerprint 闸：${result.error}`);
      process.exit(1);
    }
    if (writeBaseline) {
      console.log(
        `✓ 已写 baseline → ${BASELINE_PATH} (appVersion=${result.current.appVersion}, ios=${result.current.ios}, android=${result.current.android})`,
      );
    } else {
      console.log(
        `✓ OTA fingerprint 闸通过 (appVersion=${result.current.appVersion}, ios=${result.current.ios}, android=${result.current.android})`,
      );
    }
  } catch (err) {
    console.error(`✗ OTA fingerprint 闸异常：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
/* eslint-enable no-console -- 配对文件头 disable */

#!/usr/bin/env node
/* eslint-disable no-console -- Node 发布脚本，console 即输出手段 */
/**
 * SIGLA-669：`eas update` 唯一入口。
 *
 * 禁止裸跑 `eas update`：漏 `--environment` 会把 EXPO_PUBLIC_* 内联成 undefined。
 * 本脚本强制 channel ↔ environment 对齐、production 默认 10% 灰度，并先跑 fingerprint 闸。
 *
 * 用法：
 *   pnpm --filter mobile ota:update -- --channel preview --environment preview -m "fix: …"
 *   pnpm --filter mobile ota:update -- --channel production --environment production -m "fix: …"
 *
 * 止血（不经本脚本）：`eas channel:pause production` / `eas channel:resume production`
 * OTA ≠ kill switch——紧急停机归 apps/server。
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readEasJson } from "./easJson.mjs";
import { runOtaFingerprintGate } from "./otaFingerprintGate.mjs";
import { otaSentryEnv } from "./otaSentry.mjs";
import { parseEasUpdateArgs, resolveEasUpdateArgv } from "./otaUpdateArgs.mjs";
import { readSentryAuthToken, sentryUploadEnv } from "./sentryEnv.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, "..");

function main(argv) {
  const parsed = parseEasUpdateArgs(argv);
  const resolved = resolveEasUpdateArgv(parsed);
  if (!resolved.ok) {
    console.error(`✗ ${resolved.error}`);
    console.error(
      '正确示例：pnpm --filter mobile ota:update -- --channel preview --environment preview -m "fix: …"',
    );
    process.exit(1);
  }

  if (resolved.appliedDefaults.rolloutPercentage !== undefined) {
    console.log(
      `ℹ production channel 未指定 --rollout-percentage，默认 ${resolved.appliedDefaults.rolloutPercentage}%（SIGLA-669：MTTR ≠ 0）。`,
    );
  }

  // Sentry：DSN 从同名 build profile 注入（EAS 服务端 environment 里没有它）；mainnet 缺 DSN / token 在发布前拦下（SIG-45）。
  const token = readSentryAuthToken(process.env);
  const sentry = otaSentryEnv({
    easJson: readEasJson(),
    channel: parsed.channel,
    baseEnv: process.env,
    sentryAuthToken: token,
  });
  if (sentry.problems.length > 0) {
    console.error(
      `✗ mainnet OTA 的 Sentry fail-closed（ADR-0317）：\n  - ${sentry.problems.join("\n  - ")}`,
    );
    process.exit(1);
  }
  if (!sentry.env.EXPO_PUBLIC_SENTRY_DSN) {
    console.warn(
      `⚠ channel ${parsed.channel} 的 build profile 没有 EXPO_PUBLIC_SENTRY_DSN：本次 OTA 不上报 Sentry。`,
    );
  }

  console.log("→ 跑 OTA fingerprint 闸…");
  const gate = runOtaFingerprintGate();
  if (!gate.ok) {
    console.error(`✗ ${gate.error}`);
    process.exit(1);
  }
  console.log("✓ fingerprint 闸通过");

  console.log(`→ eas update ${resolved.argv.join(" ")}`);
  const result = spawnSync("pnpm", ["exec", "eas", "update", ...resolved.argv], {
    cwd: mobileRoot,
    stdio: "inherit",
    env: { ...process.env, ...sentry.env },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);

  // OTA 的 JS 包是 `eas update` 自己 bundle 的（留在 `dist/`，含 `--dump-sourcemap` 的 map，Debug ID 已注入），
  // 发布成功后把 map 传给 Sentry，OTA 上线的崩溃栈才能符号化（ADR-0317，SIG-57）。
  if (!token) {
    console.warn(
      "⚠ 没有 Sentry auth token（SENTRY_AUTH_TOKEN 或 ~/.sigla/sentry/auth-token）：OTA 已发布，但未上传 source map。",
    );
    return;
  }
  console.log("→ 上传 OTA source map 到 Sentry（sentry-expo-upload-sourcemaps dist）…");
  const upload = spawnSync("pnpm", ["exec", "sentry-expo-upload-sourcemaps", "dist"], {
    cwd: mobileRoot,
    stdio: "inherit",
    env: { ...process.env, ...sentryUploadEnv(process.env, token) },
  });
  if (upload.status !== 0) {
    console.error(
      "✗ OTA 已发布，但 source map 上传失败：补传 `pnpm exec sentry-expo-upload-sourcemaps dist`（在 apps/mobile）。",
    );
    process.exit(upload.status ?? 1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
/* eslint-enable no-console -- 配对文件头 disable */

#!/usr/bin/env node
/**
 * SIGLA-669：`eas update` 参数护栏（纯核，可单测）。
 *
 * 硬规则（FINDINGS §3.4 / §3.5 / §5 R1）：
 * - 必须带 `--environment`（漏了会回落本地 .env，EXPO_PUBLIC_* 内联成 undefined → 全量登录挂掉）
 * - `--environment` 必须与目标 channel 对齐
 * - production channel 默认 `--rollout-percentage 10`（MTTR ≠ 0，坏包必再跑一次）
 * - OTA 只准修复，不准发功能（由 message / 流程纪律约束，不在此造 feature-flag 产品）
 */

/** @typedef {{ channel: string | null, environment: string | null, rolloutPercentage: number | null, message: string | null, rest: string[] }} ParsedEasUpdateArgs */

/** channel → 应对齐的 EAS environment（与 eas.json build profile 一一对应） */
export const CHANNEL_ENVIRONMENT = Object.freeze({
  development: "development",
  preview: "preview",
  production: "production",
  // production-testnet 包的 HL 网络钉在 profile env；EAS environment 仍用 production
  //（同一 ASC App / 同一套 secret），但 channel 独立以免 mainnet OTA 落到 testnet 包。
  "production-testnet": "production",
});

/**
 * @param {string[]} argv
 * @returns {ParsedEasUpdateArgs}
 */
export function parseEasUpdateArgs(argv) {
  /** @type {ParsedEasUpdateArgs} */
  const out = {
    channel: null,
    environment: null,
    rolloutPercentage: null,
    message: null,
    rest: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--channel" && next !== undefined) {
      out.channel = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--channel=")) {
      out.channel = arg.slice("--channel=".length);
      continue;
    }
    if (arg === "--environment" && next !== undefined) {
      out.environment = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--environment=")) {
      out.environment = arg.slice("--environment=".length);
      continue;
    }
    if (arg === "--rollout-percentage" && next !== undefined) {
      out.rolloutPercentage = Number(next);
      i += 1;
      continue;
    }
    if (arg.startsWith("--rollout-percentage=")) {
      out.rolloutPercentage = Number(arg.slice("--rollout-percentage=".length));
      continue;
    }
    if ((arg === "--message" || arg === "-m") && next !== undefined) {
      out.message = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--message=")) {
      out.message = arg.slice("--message=".length);
      continue;
    }
    out.rest.push(arg);
  }

  return out;
}

/**
 * 校验并补齐推送参数。失败返回 { ok:false, error }；成功返回可直接拼给 eas 的 argv。
 *
 * @param {ParsedEasUpdateArgs} parsed
 * @returns {{ ok: true, argv: string[], appliedDefaults: { rolloutPercentage?: number } } | { ok: false, error: string }}
 */
export function resolveEasUpdateArgv(parsed) {
  if (!parsed.channel) {
    return {
      ok: false,
      error:
        "缺少 --channel。<channel> 必须是 development | preview | production | production-testnet。",
    };
  }
  if (!(parsed.channel in CHANNEL_ENVIRONMENT)) {
    return {
      ok: false,
      error: `未知 channel "${parsed.channel}"。允许：${Object.keys(CHANNEL_ENVIRONMENT).join(" | ")}。`,
    };
  }
  if (!parsed.environment) {
    return {
      ok: false,
      error:
        "缺少 --environment。🔴 漏带会回落本地 .env，EXPO_PUBLIC_* 内联成 undefined，一推全量登录挂掉且 binary 侧零征兆（SIGLA-669 / FINDINGS §3.4）。" +
        `本 channel 应对齐 --environment ${CHANNEL_ENVIRONMENT[parsed.channel]}。`,
    };
  }
  const expected = CHANNEL_ENVIRONMENT[parsed.channel];
  if (parsed.environment !== expected) {
    return {
      ok: false,
      error: `channel "${parsed.channel}" 必须配 --environment ${expected}（收到 "${parsed.environment}"）。`,
    };
  }

  /** @type {{ rolloutPercentage?: number }} */
  const appliedDefaults = {};
  let rollout = parsed.rolloutPercentage;
  if (parsed.channel === "production" && rollout === null) {
    rollout = 10;
    appliedDefaults.rolloutPercentage = 10;
  }
  if (rollout !== null) {
    if (!Number.isInteger(rollout) || rollout < 1 || rollout > 100) {
      return {
        ok: false,
        error: `--rollout-percentage 须为 1..100 整数（收到 ${String(parsed.rolloutPercentage)}）。`,
      };
    }
  }

  /** @type {string[]} */
  const argv = ["--channel", parsed.channel, "--environment", parsed.environment];
  if (rollout !== null) {
    argv.push("--rollout-percentage", String(rollout));
  }
  if (parsed.message !== null) {
    argv.push("--message", parsed.message);
  }
  argv.push(...parsed.rest);

  return { ok: true, argv, appliedDefaults };
}

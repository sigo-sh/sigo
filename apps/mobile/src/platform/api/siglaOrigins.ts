/**
 * siglaOrigins — 第一方 API（`apps/server`）、Bot Worker（`apps/bot`）、策略脚本 Worker（`apps/strategy`，SIGLA-1978）、交易执行环境 Worker（`apps/execution`，SIG-89）与 Sigla web
 * 站点的 origin 表（ADR-0209）。
 *
 * web 站点 = 对外链接（推荐码 / 分享）与配对二维码认的站点，与 web 壳构建期 `SIGLA_PUBLIC_WEB_ORIGIN` 同值（ADR-0210 §5）。
 *
 * 四者都与 HL 网络一一绑定（develop → testnet 部署 / main → mainnet 部署；bot 与 strategy 用 server 的会话验证 RPC
 * 认 users 会话，必须同一套环境），故写成代码常量、按当前网络选。release 包的 origin 只由
 * commit + `EXPO_PUBLIC_HL_NETWORK` 决定，不读出包机器上的 `.env.local`——不存在「漏配」这一态。
 *
 * 开发期覆盖：`EXPO_PUBLIC_SIGLA_API_BASE_URL` / `EXPO_PUBLIC_SIGLA_BOT_BASE_URL` / `EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL` / `EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL` 只在 `__DEV__` 下生效
 * （指本地 `wrangler dev`），release 包里该分支整段不走，填了 127.0.0.1 也烧不进 TestFlight。
 *
 * ⚠️ `EXPO_PUBLIC_*` 必须写成字面量成员表达式（见 apps/mobile/src/platform/network/AGENTS.md）。
 */
import type { Network } from "@sigla/shared-kernel";

import { platformRuntime } from "../../boot/platformRuntime";

interface SiglaOrigins {
  readonly api: string;
  readonly bot: string;
  readonly strategy: string;
  readonly execution: string;
  readonly web: string;
}

const ORIGINS: Record<Network, SiglaOrigins> = {
  testnet: {
    api: "https://api.testnet.sigla.pro",
    bot: "https://bot.testnet.sigla.pro",
    strategy: "https://strategy.testnet.sigla.pro",
    execution: "https://execution.testnet.sigla.pro",
    web: "https://testnet.sigla.pro",
  },
  mainnet: {
    api: "https://api.sigla.pro",
    bot: "https://bot.sigla.pro",
    strategy: "https://strategy.sigla.pro",
    execution: "https://execution.sigla.pro",
    web: "https://sigla.pro",
  },
};

function httpOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 开发期覆盖值的归一化：只取 origin；非 http(s) / 解析失败直接抛——dev 配错应当场看见，而不是静默回落。
 * `raw` 收 `unknown`：expo-modules-core 把 `ProcessEnv` 的字符串索引标成 `any`，
 * 字面量 `process.env.EXPO_PUBLIC_*` 仍须原样传进来（Expo 只内联该成员表达式）。
 */
function devOverride(name: string, raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const origin = httpOrigin(trimmed);
  if (origin === undefined)
    throw new Error(`${name} must be an http(s) URL, got ${JSON.stringify(raw)}.`);
  return origin;
}

function devApiOverride(): string | undefined {
  if (!__DEV__) return undefined;
  return devOverride("EXPO_PUBLIC_SIGLA_API_BASE_URL", process.env.EXPO_PUBLIC_SIGLA_API_BASE_URL);
}

function devBotOverride(): string | undefined {
  if (!__DEV__) return undefined;
  return devOverride("EXPO_PUBLIC_SIGLA_BOT_BASE_URL", process.env.EXPO_PUBLIC_SIGLA_BOT_BASE_URL);
}

function devStrategyOverride(): string | undefined {
  if (!__DEV__) return undefined;
  return devOverride(
    "EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL",
    process.env.EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL,
  );
}

/** 当前网络的 User API origin（开发期可被覆盖）。 */
export function siglaApiOrigin(): string {
  return devApiOverride() ?? ORIGINS[platformRuntime.network.getCurrentNetwork()].api;
}

/**
 * 往平台运行时的 `api` 注入第一方 API origin（ADR-0083 D8）：mobile 天生跨源，没有「同源」可回落。
 * 壳 bootstrap 调用一次（须早于任何消费方发第一个请求）。
 */
export function configureApiBaseUrl(): void {
  platformRuntime.api.setBaseUrl(siglaApiOrigin());
}

/** 当前网络的 Bot Worker origin（开发期可被覆盖）。 */
export function siglaBotOrigin(): string {
  return devBotOverride() ?? ORIGINS[platformRuntime.network.getCurrentNetwork()].bot;
}

/** 当前网络的策略脚本 Worker origin（开发期可被覆盖）。 */
export function siglaStrategyOrigin(): string {
  return devStrategyOverride() ?? ORIGINS[platformRuntime.network.getCurrentNetwork()].strategy;
}

function devExecutionOverride(): string | undefined {
  if (!__DEV__) return undefined;
  return devOverride(
    "EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL",
    process.env.EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL,
  );
}

/** 当前网络的交易执行环境 Worker origin（开发期可被覆盖；SIG-89）。 */
export function siglaExecutionOrigin(): string {
  return devExecutionOverride() ?? ORIGINS[platformRuntime.network.getCurrentNetwork()].execution;
}

/** 当前网络的 Sigla web 站点：对外链接从这里拼（不开发期覆盖——发给别人的链接不该指向本机）。 */
export function siglaWebOrigin(): string {
  return ORIGINS[platformRuntime.network.getCurrentNetwork()].web;
}

/**
 * 本构建可能写过会话的全部 API origin：两网常量 + 开发期覆盖值。
 * 用户会话按「API 环境 + 钱包地址」隔离，移除钱包 / 重置要逐 origin 清——安全存储没有枚举能力，故由这里给出确定性清单。
 */
export function knownApiOrigins(): readonly string[] {
  const override = devApiOverride();
  return [ORIGINS.testnet.api, ORIGINS.mainnet.api, ...(override === undefined ? [] : [override])];
}

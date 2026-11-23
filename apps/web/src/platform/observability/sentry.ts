/**
 * web 壳唯一的 Sentry 初始化点（ADR-0317）。本壳其余文件不 import `@sentry/*`（ESLint `sentry-import-fence`），
 * 脱敏、采集开关与采样都在 `@sigla/observability` 里定，这里只接壳的构建期常量与登录态。
 *
 * DSN 来自构建期公开变量 `SIGLA_PUBLIC_SENTRY_DSN`（缺失 = 不初始化，打一条 `telemetry_disabled`）。
 * 桌面壳渲染层（`VITE_SIGLA_SHELL=desktop`）也走这里，上报到 `sigla-desktop` 项目（SIG-58）：`build:desktop` 时
 * `SIGLA_PUBLIC_SENTRY_DSN` 给的是桌面项目的 DSN，release 由 vite.config 按 `sigla-desktop@…` 注入（与 main 进程同名）。
 */
import {
  bindSentryUser as bindUser,
  firstPartyTracePropagationTargets,
  type SentryUserIdSource,
} from "@sigla/observability";
import { initSentry, setSentryUser, type BrowserSentryConfig } from "@sigla/observability/browser";

import { sentryRelease } from "@/platform/shell/env";

export interface WebSentryOptions {
  readonly dsn: string | undefined;
  readonly network: "testnet" | "mainnet";
  /** dev 构建（本地联调）标 `local` environment。 */
  readonly isDev: boolean;
  readonly isDesktopShell: boolean;
  /** 自家 api / bot / strategy 的 origin。 */
  readonly firstPartyOrigins: readonly (string | undefined)[];
  readonly transport?: BrowserSentryConfig["transport"];
}

/** 初始化浏览器 SDK；返回是否已初始化。 */
export function initWebSentry(options: WebSentryOptions): boolean {
  const runtime = options.isDesktopShell ? "desktop" : "web";
  return initSentry({
    runtime,
    dsn: options.dsn || undefined,
    environment: options.isDev ? "local" : options.network,
    release: sentryRelease ?? `sigla-${runtime}@0.0.0+local`,
    // 自家 origin 的锚定前缀，排除匿名公开读端（规则在 `@sigla/observability`，ADR-0317 §4）
    tracePropagationTargets: firstPartyTracePropagationTargets(options.firstPartyOrigins),
    ...(options.transport && { transport: options.transport }),
  });
}

/** 探针错误的消息前缀（验证时在 Sentry 里按它搜）。 */
export const SENTRY_PROBE_MESSAGE = "sigla sentry probe (renderer)";

/**
 * 构建期开了探针（`SIGLA_PUBLIC_SENTRY_PROBE=1`，只用于本地验证包）：`delayMs` 后从打包代码里抛一个未捕获错误，
 * 由 SDK 的全局 onerror 接住上报——栈帧落在打包产物里，用来验 source map 还原。
 */
export function scheduleSentryProbe(enabled: boolean, delayMs = 3000): void {
  if (!enabled) return;
  setTimeout(() => {
    throw new Error(`${SENTRY_PROBE_MESSAGE} @ ${new Date().toISOString()}`);
  }, delayMs);
}

/** 登录后 `setUser({ id: hashUserId(user_id) })`、登出清空（ADR-0317 §3）；返回退订函数。 */
export function bindSentryUser(session: SentryUserIdSource): () => void {
  return bindUser(session, setSentryUser);
}

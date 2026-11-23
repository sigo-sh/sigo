/**
 * `@sigla/observability/browser`：浏览器壳（web / desktop renderer）的 Sentry 接线（ADR-0317）。
 * 壳只在自己唯一的 `platform/observability/sentry.ts` 里调这里的函数，不直接碰 `@sentry/react`。
 */
import {
  breadcrumbsIntegration,
  browserTracingIntegration,
  captureException,
  flush,
  httpClientIntegration,
  init,
  setUser,
  startSpan,
  type BrowserOptions,
} from "@sentry/react";

import { createSentryCriticalPathTracer, installCriticalPathTracer } from "./criticalPath";
import { hashUserId } from "./hashUserId";
import { buildSentryOptions, type SentryEnvironment } from "./sentryOptions";

export interface BrowserSentryConfig {
  readonly runtime: "web" | "desktop";
  /** 构建期公开变量（`SIGLA_PUBLIC_SENTRY_DSN`）。缺失 = 不初始化。 */
  readonly dsn: string | undefined;
  readonly environment: SentryEnvironment;
  readonly release: string;
  /**
   * 只列自家 api / bot / strategy 主机（ADR-0317 §4）：这些请求带 `sentry-trace` / `baggage` 头，
   * 5xx 时 httpClient 集成另报一条事件。绝不放 HL / Polymarket / 第三方——那会给它们的请求加头、触发预检被拒。
   */
  readonly tracePropagationTargets: readonly (string | RegExp)[];
  /** 测试注入假 transport；生产不传（SDK 默认 fetch transport）。 */
  readonly transport?: BrowserOptions["transport"];
}

/** 初始化浏览器 SDK 并装上关键路径 tracer；DSN 缺失时不初始化并打一条结构化日志，返回是否已初始化。 */
export function initSentry(config: BrowserSentryConfig): boolean {
  if (!config.dsn) {
    // eslint-disable-next-line no-console -- 结构化启动日志用 info：遥测关闭是配置状态，不是告警
    console.info(JSON.stringify({ event: "telemetry_disabled", runtime: config.runtime }));
    return false;
  }
  const targets = [...config.tracePropagationTargets];
  init({
    ...buildSentryOptions(config.runtime, {
      dsn: config.dsn,
      environment: config.environment,
      release: config.release,
    }),
    ...(config.transport && { transport: config.transport }),
    tracePropagationTargets: targets,
    integrations: (defaults) => [
      // console breadcrumb 关掉（ADR-0317 §3）：v11 由独立的 Console 集成采集，整个摘掉；默认 Breadcrumbs 集成
      // 还收 DOM 点击（选择器里可能带文案），换成只收导航与网络请求的那份。`beforeBreadcrumb` 再兜一层。
      ...defaults.filter(
        (integration) => integration.name !== "Breadcrumbs" && integration.name !== "Console",
      ),
      breadcrumbsIntegration({ dom: false, sentry: false }),
      browserTracingIntegration(),
      httpClientIntegration({
        failedRequestTargets: targets,
        failedRequestStatusCodes: [[500, 599]],
      }),
    ],
  });
  // 关键路径 span（SIG-60）：业务侧经 `.` 门的 traceCriticalPath 开，tracer 只在 SDK 初始化后装上。
  installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));
  return true;
}

/** React ErrorBoundary 的 `onError`：上报渲染期错误（未初始化时 SDK 自身 no-op）。 */
export function reportBoundaryError(error: unknown): void {
  captureException(error, { mechanism: { type: "react.error-boundary", handled: true } });
}

/** 登录 / 登出：只上报哈希后的用户 id（ADR-0317 §3），传 `null` 清空。 */
export function setSentryUser(userId: string | null): void {
  setUser(userId === null ? null : { id: hashUserId(userId) });
}

/** 等在途事件发完（测试与页面卸载前用）；未初始化时立即返回 true。 */
export function flushSentry(timeoutMs: number): Promise<boolean> {
  return flush(timeoutMs);
}

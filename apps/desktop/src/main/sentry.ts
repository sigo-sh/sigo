/**
 * 桌面壳 main 进程唯一的 Sentry 初始化点（ADR-0317，SIG-58）。脱敏、采集开关、采样与摘掉的集成都在
 * `@sigla/observability/electron` 里定，这里只把打包期常量翻成 DSN / environment / release。
 *
 * 渲染层不在这里：它与 web 同一条 `/browser` 初始化路径（apps/web `platform/observability/sentry.ts`），直连 ingest。
 */
import {
  initElectronMainSentry,
  reportMainError,
  type ElectronMainSentryConfig,
} from "@sigla/observability/electron";

export interface DesktopMainSentryOptions {
  /** 打包期 `SIGLA_PUBLIC_SENTRY_DSN`；空串 / 缺失 = 不初始化。 */
  readonly dsn: string | undefined;
  /** 打包网络（`NETWORK`）。 */
  readonly network: string;
  /** `app.isPackaged`：未打包（本地 `pnpm -F desktop dev` / e2e）标 `local` environment。 */
  readonly isPackaged: boolean;
  readonly release: string;
  readonly transport?: ElectronMainSentryConfig["transport"];
}

/** 初始化 main 进程 SDK（在 `app` ready 之前调）；返回是否已初始化。 */
export function initDesktopMainSentry(options: DesktopMainSentryOptions): boolean {
  const environment = !options.isPackaged
    ? "local"
    : options.network === "mainnet"
      ? "mainnet"
      : "testnet";
  return initElectronMainSentry({
    dsn: options.dsn || undefined,
    environment,
    release: options.release,
    ...(options.transport && { transport: options.transport }),
  });
}

/** 探针错误的消息前缀（验证时在 Sentry 里按它搜）。 */
export const MAIN_SENTRY_PROBE_MESSAGE = "sigla sentry probe (main)";

/**
 * 构建期开了探针（`SIGLA_PUBLIC_SENTRY_PROBE=1`，只用于本地验证包）：`delayMs` 后从 main 的打包代码里上报一条错误，
 * 栈帧落在 `out/main/index.js`，用来验 source map 还原。
 */
export function scheduleMainSentryProbe(enabled: boolean, delayMs = 3000): void {
  if (!enabled) return;
  setTimeout(() => {
    reportMainError(new Error(`${MAIN_SENTRY_PROBE_MESSAGE} @ ${new Date().toISOString()}`));
  }, delayMs);
}

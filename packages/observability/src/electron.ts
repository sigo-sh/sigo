/**
 * `@sigla/observability/electron`：桌面壳 **main 进程**的 Sentry 接线（ADR-0317，SIG-58）。
 * 只能在 Electron main 里 import（`@sentry/electron/main` 顶层就 import `electron`）；壳只在 `src/main/sentry.ts` 调这里。
 *
 * 渲染层不走 `@sentry/electron/renderer`：它把事件经 IPC / 自定义协议转给 main，要在 sandbox preload 里开 `ipcRenderer`
 * 或再登记一个特权 scheme。渲染层复用 `/browser` 门（与 web 同一条初始化路径），直连 ingest（桌面 CSP 已放行）。
 */
import type { createTransport, Transport } from "@sentry/core";
import {
  captureException,
  flush,
  init,
  type ElectronMainOptions,
  type IPCMode,
} from "@sentry/electron/main";

import { buildSentryOptions, type SentryEnvironment } from "./sentryOptions";

export interface ElectronMainSentryConfig {
  /** 打包期常量（electron-vite `define` 注入的 `SIGLA_PUBLIC_SENTRY_DSN`）。缺失 = 不初始化。 */
  readonly dsn: string | undefined;
  readonly environment: SentryEnvironment;
  readonly release: string;
  /** 测试注入假 transport；生产不传（SDK 默认的 Electron net 离线缓存 transport）。 */
  readonly transport?: (options: Parameters<typeof createTransport>[0]) => Transport;
}

/**
 * 摘掉的默认集成：
 * - `SentryMinidump`：native crash minidump 上传，本票不做（量起来后再开票）；
 * - `Screenshots`：截图即用户屏幕内容；
 * - `PreloadInjection` / `RendererEventLoopBlock`：都给 `@sentry/electron/renderer` 用，渲染层不走它（见文件头注）——
 *   前者还会往 session 里塞 preload；
 * - `Console`：console breadcrumb 关（ADR-0317 §3）；
 * - `ContextLines` / `LocalVariables` / `LocalVariablesAsync`：源码行 / 栈帧局部变量（`dataCollection` 已关，这里连集成一起
 *   摘，双保险；Node ≥ 19 时 SDK 装的是 `LocalVariablesAsync`）。
 */
const DROPPED_INTEGRATIONS = new Set([
  "SentryMinidump",
  "Screenshots",
  "PreloadInjection",
  "RendererEventLoopBlock",
  "Console",
  "ContextLines",
  "LocalVariables",
  "LocalVariablesAsync",
]);

/** 不开任何 renderer → main 的 IPC 通道（既不 `ipcMain.on`，也不登记 `sentry-ipc://` 特权 scheme）。 */
const IPC_NONE = 0 as IPCMode;

/**
 * 初始化 main 进程 SDK（必须在 `app` ready 之前调，SDK 要挂 ready 前的生命周期事件）。
 * DSN 缺失时不初始化并打一条结构化日志，返回是否已初始化。
 */
export function initElectronMainSentry(config: ElectronMainSentryConfig): boolean {
  if (!config.dsn) {
    // eslint-disable-next-line no-console -- 结构化启动日志用 info：遥测关闭是配置状态，不是告警
    console.info(JSON.stringify({ event: "telemetry_disabled", runtime: "desktop" }));
    return false;
  }
  // static 生命周期下流式钩子 `beforeSendSpan` 不生效（SDK 还会告警），摘掉。
  const { beforeSendSpan: _beforeSendSpan, ...base } = buildSentryOptions("desktop", {
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
  });
  init({
    ...base,
    ...(config.transport && { transport: config.transport }),
    ipcMode: IPC_NONE,
    // SDK 默认 `traceLifecycle: "stream"`（span 分批流式出境）会绕过 `beforeSendTransaction`——脱敏钩子挂不上。
    // 改回 `static`：span 树攒成 transaction 再出境，经 `buildSentryOptions` 的 `beforeSendTransaction` 白名单脱敏。
    traceLifecycle: "static",
    integrations: (defaults: readonly { readonly name: string }[]) =>
      defaults.filter((integration) => !DROPPED_INTEGRATIONS.has(integration.name)),
    // `@sentry/electron@8.4.0` 钉死 `@sentry/core@11.10.0`，与本包其余门的 `^11.13` 是两份 core：钩子签名运行时一致，类型上
    // 是两个不相干的 `Scope` 类，只能经 unknown 过桥。
  } as unknown as ElectronMainOptions);
  return true;
}

/** 上报一个 main 进程里接住的错误（未初始化时 SDK 自身 no-op）。 */
export function reportMainError(error: unknown): void {
  captureException(error, { mechanism: { type: "electron.main", handled: true } });
}

/** 等在途事件发完（测试与退出前用）；未初始化时立即返回 true。 */
export function flushElectronMainSentry(timeoutMs: number): Promise<boolean> {
  return flush(timeoutMs);
}

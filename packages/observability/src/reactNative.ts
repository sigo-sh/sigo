/**
 * `@sigla/observability/react-native`：mobile 壳（Expo / RN）的 Sentry 接线（ADR-0317）。
 * 壳只在自己唯一的 `platform/observability/sentry.ts` 里调这里的函数，不直接碰 `@sentry/react-native`。
 *
 * 与 `/browser` 的差异（都因 RN SDK v8 钉在 `@sentry/core` 10.x，而本包的 `.` 门与 `/browser` 在 11.x）：
 * - v8 的 `ReactNativeOptions` 把 `dataCollection` 整个 `Omit` 掉了，PII 开关仍是 v10 的 `sendDefaultPii`，
 *   所以这里不展开 `buildSentryOptions` 的 `dataCollection`、改写 `sendDefaultPii: false`；
 *   脱敏钩子（`beforeSend` 等）与采样照常取自 `buildSentryOptions`——「脱敏单点」不变。
 * - 原生层（Cocoa / Android SDK）自己采的面包屑与附件不经 JS 钩子，须在这里逐项关掉。
 */
import {
  breadcrumbsIntegration,
  captureException,
  flush,
  init,
  setUser,
  startSpan,
  type ReactNativeOptions,
} from "@sentry/react-native";

import { createSentryCriticalPathTracer, installCriticalPathTracer } from "./criticalPath";
import { hashUserId } from "./hashUserId";
import { buildSentryOptions, type SentryEnvironment } from "./sentryOptions";

export interface ReactNativeSentryConfig {
  /** 构建期公开变量（`EXPO_PUBLIC_SENTRY_DSN`）。缺失或空串 = 不初始化。 */
  readonly dsn: string | undefined;
  readonly environment: SentryEnvironment;
  /** `sigla-mobile@<版本>+<buildNumber>`，与 source map / dSYM 上传用的 release 同名。 */
  readonly release: string;
  /** 原生构建号（`dist`），source map 按 release + dist 配对。 */
  readonly dist: string | undefined;
  /**
   * 只列当前网络自家 api / bot / strategy 的 origin（ADR-0317 §4）：这些请求带 `sentry-trace` / `baggage` 头。
   * 绝不放 HL / Polymarket / 第三方。
   */
  readonly tracePropagationTargets: readonly (string | RegExp)[];
  /** 测试注入假 transport（同时须 `enableNative: false`）；生产不传。 */
  readonly transport?: ReactNativeOptions["transport"];
  /** 测试在无原生模块的环境里设 `false`；生产不传（= 开，抓原生崩溃）。 */
  readonly enableNative?: boolean;
}

/** 初始化 RN SDK 并装上关键路径 tracer；DSN 缺失时不初始化并打一条结构化日志，返回是否已初始化。 */
export function initSentry(config: ReactNativeSentryConfig): boolean {
  if (!config.dsn) {
    // eslint-disable-next-line no-console -- 结构化启动日志用 info：遥测关闭是配置状态，不是告警
    console.info(JSON.stringify({ event: "telemetry_disabled", runtime: "mobile" }));
    return false;
  }
  // `dataCollection` 是 v11 core 的概念，RN v8 不认：整个丢掉，PII 由下面的 `sendDefaultPii: false` 管。
  const {
    dataCollection: _dataCollection,
    tracesSampler,
    beforeSend,
    beforeSendTransaction,
    // core 10 的 `beforeSendSpan` 收 v1 SpanJSON、且 RN v8 不走流式 span：span 经 transaction 出境、由 beforeSendTransaction 脱敏。
    beforeSendSpan: _beforeSendSpan,
    ...base
  } = buildSentryOptions("mobile", {
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
  });
  init({
    ...base,
    // core 10 / 11 两份 `TracesSamplerSamplingContext` 在 `attributes` 可选性上不兼容，运行时形状一致（name / attributes / inheritOrSampleWith）。
    tracesSampler: (context) => tracesSampler({ ...context, attributes: context.attributes ?? {} }),
    // 同上：两份 core 的 `ErrorEvent` / `SpanJSON` 类型不互通，函数体只读写两版共有的字段。
    beforeSend: beforeSend as unknown as NonNullable<ReactNativeOptions["beforeSend"]>,
    beforeSendTransaction: beforeSendTransaction as unknown as NonNullable<
      ReactNativeOptions["beforeSendTransaction"]
    >,
    ...(config.dist && { dist: config.dist }),
    ...(config.transport && { transport: config.transport }),
    ...(config.enableNative !== undefined && { enableNative: config.enableNative }),
    sendDefaultPii: false,
    // 钉死 static（SIG-45 review #11）：core 10 默认就是 static，span 攒成 transaction 经 beforeSendTransaction 脱敏；
    // 升到 core 11 默认会变 `stream`，span 改走 v2 item、绕过 beforeSendTransaction，而本门摘掉了 beforeSendSpan。显式写死，
    // 升级时不静默漏出。
    traceLifecycle: "static",
    tracePropagationTargets: [...config.tracePropagationTargets],
    // 不采附件：截图 / view hierarchy 会带屏幕上的地址、金额与聊天正文。
    attachScreenshot: false,
    attachViewHierarchy: false,
    // 失败请求另报事件、触摸交互 span 都不要：server 自己会报 5xx，触摸 span 名带组件文案。
    enableCaptureFailedRequests: false,
    enableUserInteractionTracing: false,
    // 原生层面包屑不过 JS 的 `beforeBreadcrumb`：逐项关（iOS 系统事件 / 网络，Android 生命周期 / 系统 / 连接）。
    enableAutoBreadcrumbTracking: false,
    enableNetworkBreadcrumbs: false,
    enableNetworkEventBreadcrumbs: false,
    enableActivityLifecycleBreadcrumbs: false,
    enableAppLifecycleBreadcrumbs: false,
    enableSystemEventBreadcrumbs: false,
    enableAppComponentBreadcrumbs: false,
    // 没有 JS 级 console 面包屑（ADR-0317 §3）：默认 Breadcrumbs 集成换成只收网络请求的那份。
    integrations: (defaults) => [
      ...defaults.filter((integration) => integration.name !== "Breadcrumbs"),
      breadcrumbsIntegration({
        console: false,
        dom: false,
        history: false,
        sentry: false,
        fetch: true,
        xhr: true,
      }),
    ],
  });
  // 关键路径 span（SIG-60）：RN SDK 自带的 startSpan（core 10），span 经 transaction 出境。
  installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));
  return true;
}

/**
 * 三层 ErrorBoundary 的上报口（未初始化时 SDK 自身 no-op）。`scope`（`screen:trade` / `sheet` / `root`）是壳里的静态标识，
 * 作 `kind` tag 便于按层过滤；组件栈不带（不在白名单里）。
 */
export function reportBoundaryError(error: unknown, scope: string): void {
  captureException(error, {
    mechanism: { type: "react.error-boundary", handled: true },
    captureContext: { tags: { event: "error_boundary", kind: scope } },
  });
}

/** 登录 / 登出：只上报哈希后的用户 id（ADR-0317 §3），传 `null` 清空。 */
export function setSentryUser(userId: string | null): void {
  setUser(userId === null ? null : { id: hashUserId(userId) });
}

/** 等在途事件发完（测试与验收崩溃用）；未初始化时立即返回 true。 */
export function flushSentry(): Promise<boolean> {
  return flush();
}

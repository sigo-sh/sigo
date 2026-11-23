/**
 * 全部运行时共用的 Sentry 选项底座（ADR-0317 §3 / §7）。各运行时门（`/browser`、`/cloudflare`）在它之上
 * 只补自己的集成与 transport，脱敏钩子、PII 开关与采样**只在这里定一次**。
 */
import type {
  Breadcrumb,
  DataCollection,
  ErrorEvent,
  StreamedSpanJSON,
  TracesSamplerSamplingContext,
  TransactionEvent,
} from "@sentry/core";

import { scrubBreadcrumb, scrubEvent, scrubStreamedSpan } from "./scrub";

/** 运行时 = Sentry 项目（`sigla-<runtime>`，ADR-0317 §1）。 */
export type SentryRuntime =
  "web" | "mobile" | "desktop" | "server" | "bot" | "strategy" | "execution";

/** Sentry `environment`：网络（本地联调显式配了 DSN 时为 `local`）。 */
export type SentryEnvironment = "testnet" | "mainnet" | "local";

export interface SentryIdentity {
  readonly dsn: string;
  readonly environment: SentryEnvironment;
  /** `sigla-<runtime>@<版本>+<构建号或 git sha>`，见 {@link sentryRelease}。 */
  readonly release: string;
}

/**
 * 关键路径 span 的名字前缀：全采（ADR-0317 §7）。`tracesSampler` 只对 root / segment 跑，关键路径 tracer 以
 * `forceTransaction` 开 span 让它们恒为 segment（`criticalPath.ts`），本判据才对挂在父 span 下的也生效。
 */
const ALWAYS_SAMPLED_PREFIXES = ["trade.", "funding.", "bot.approval."];

export function sentryRelease(runtime: SentryRuntime, version: string, build: string): string {
  return `sigla-${runtime}@${version}+${build}`;
}

/**
 * `tracesSampler`：关键路径 1.0；其余 mainnet 0.1、testnet / local 1.0。有上游采样决定时继承（同一 trace 一棵树）。
 * 错误事件不经它（错误不采样）。
 */
export function tracesSamplerFor(environment: SentryEnvironment) {
  const fallback = environment === "mainnet" ? 0.1 : 1;
  return (context: TracesSamplerSamplingContext): number => {
    if (ALWAYS_SAMPLED_PREFIXES.some((prefix) => context.name.startsWith(prefix))) return 1;
    return context.inheritOrSampleWith(fallback);
  };
}

/**
 * SDK 侧的采集开关全关（ADR-0317 §3 的 `sendDefaultPii: false`；SDK v11 把它拆成了 `dataCollection`，
 * 且默认值是**全收**：cookie / 头 / 请求响应 body / query / 栈帧局部变量 / 源码行）。这是第一道闸，
 * 出境钩子里的白名单脱敏是第二道——两道都在，SDK 默认值改了也漏不出去。
 */
export const DATA_COLLECTION_OFF = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
} as const satisfies Required<DataCollection>;

/** {@link buildSentryOptions} 的产物：SDK 无关的公共选项子集，运行时门直接展开进各自的 `init`。 */
export interface SentryBaseOptions extends SentryIdentity {
  readonly dataCollection: typeof DATA_COLLECTION_OFF;
  readonly initialScope: { readonly tags: { readonly runtime: SentryRuntime } };
  readonly maxBreadcrumbs: number;
  readonly tracesSampler: (context: TracesSamplerSamplingContext) => number;
  readonly beforeSend: (event: ErrorEvent) => ErrorEvent | null;
  readonly beforeSendTransaction: (event: TransactionEvent) => TransactionEvent | null;
  readonly beforeBreadcrumb: (breadcrumb: Breadcrumb) => Breadcrumb | null;
  readonly beforeSendSpan: (span: StreamedSpanJSON) => StreamedSpanJSON;
}

/**
 * 公共选项：采集开关全关（{@link DATA_COLLECTION_OFF}）、四个出境钩子接白名单脱敏、按环境采样。
 * Session Replay / Profiling 不开（ADR-0317 Consequences）——运行时门不加对应集成；console breadcrumb 由运行时门关集成，
 * `beforeBreadcrumb` 再兜一层。
 */
export function buildSentryOptions(
  runtime: SentryRuntime,
  identity: SentryIdentity,
): SentryBaseOptions {
  return {
    dsn: identity.dsn,
    environment: identity.environment,
    release: identity.release,
    dataCollection: DATA_COLLECTION_OFF,
    initialScope: { tags: { runtime } },
    maxBreadcrumbs: 50,
    tracesSampler: tracesSamplerFor(identity.environment),
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
    // v11 默认流式 span：不经 beforeSendTransaction，属性另走这一道白名单（SIG-60）。
    beforeSendSpan: (span) => scrubStreamedSpan(span),
  };
}

/**
 * `@sigla/observability` 的 `.` 门（ADR-0317）：纯 TS、无 Sentry 运行时依赖，两壳 / Worker / 测试都能吃。
 * 运行时 SDK 封装在 `/browser`、`/cloudflare` 门；只有它们与各壳唯一的 `platform/observability/sentry.ts`
 * 准 import `@sentry/*`（ESLint `sentry-import-fence`）。
 */
export {
  CRITICAL_SPAN_ATTRIBUTES,
  CRITICAL_SPANS,
  FAILURE_KINDS,
  traceCriticalPath,
  USER_OUTCOMES,
  VERDICT_OK,
  type CriticalPathTracer,
  type CriticalSpanAttributes,
  type CriticalSpanName,
  type FailureKind,
  type SpanJudge,
  type SpanVerdict,
  type UserOutcome,
} from "./criticalPath";
export { hashUserId } from "./hashUserId";
export {
  bindSentryUser,
  firstPartyTracePropagationTargets,
  PUBLIC_READ_PATH_PREFIXES,
  type SentryUserIdSource,
} from "./propagation";
export { maskText, scrubBreadcrumb, scrubEvent, scrubStreamedSpan, scrubUrl } from "./scrub";
export {
  buildSentryOptions,
  DATA_COLLECTION_OFF,
  sentryRelease,
  tracesSamplerFor,
  type SentryBaseOptions,
  type SentryEnvironment,
  type SentryIdentity,
  type SentryRuntime,
} from "./sentryOptions";
export { EMPTY_TRACE_CARRIER } from "./traceCarrier";
export type {
  MissingTraceCarrier,
  RpcArity,
  TraceCarrier,
  TracedRpc,
  WithTraceCarrier,
} from "./traceCarrier";

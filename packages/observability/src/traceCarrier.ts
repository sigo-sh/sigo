/**
 * 跨 Worker RPC 的 trace 载体（ADR-0317 §4）：调用方用 `currentTraceCarrier()` 取当前 trace，
 * 作为**每个** `WorkerEntrypoint` 公开方法的末位必填参数传过去，被调方用 `withRpcSpan(carrier, name, fn)` 接续。
 * 显式参数由类型系统强制、与 SDK 版本解耦（不靠 `@sentry/cloudflare` 的自动注入）。
 */
export interface TraceCarrier {
  /** `sentry-trace` 头格式：`<trace_id>-<span_id>[-<sampled>]`。 */
  readonly sentryTrace: string;
  /** W3C `baggage` 头（dynamic sampling context）。 */
  readonly baggage: string;
}

/** 没有 trace 时的 carrier（调用方没有活动 span / 信封没带）：被调方据此开新 trace。 */
export const EMPTY_TRACE_CARRIER: TraceCarrier = Object.freeze({ sentryTrace: "", baggage: "" });

/**
 * 被调方收到的 carrier 归一化：Worker 之间发版不是原子的，未升级的调用方不传末位 carrier（收到 `undefined`），
 * 或传了别的形状——一律回落 {@link EMPTY_TRACE_CARRIER}（开新 trace），不让被调方因读字段抛 TypeError（SIG-45 review #1）。
 */
export function traceCarrierOrEmpty(value: unknown): TraceCarrier {
  if (typeof value !== "object" || value === null) return EMPTY_TRACE_CARRIER;
  const { sentryTrace, baggage } = value as Partial<Record<keyof TraceCarrier, unknown>>;
  if (typeof sentryTrace !== "string") return EMPTY_TRACE_CARRIER;
  return { sentryTrace, baggage: typeof baggage === "string" ? baggage : "" };
}

/** 不满足约束的方法被映射成这个字符串字面量类型，赋值时 tsc 报错并把原因印在类型里。 */
export type MissingTraceCarrier = "RPC 方法的末位参数必须是必填的 TraceCarrier（ADR-0317 §4）";

/**
 * RPC 契约类型闸：`TracedRpc<C>` 与 `C` 同形，当且仅当 `C` 的每个方法末位参数是必填的 `TraceCarrier`。
 * 用法：`const _check: TracedRpc<SessionRpcContract> = {} as SessionRpcContract;`，或作约束 `T extends TracedRpc<T>`。
 * 非函数成员原样放行（契约里不该有，但闸只管方法）。
 */
export type TracedRpc<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => unknown
    ? A extends readonly [...unknown[], TraceCarrier]
      ? // 可选末位（`trace?: TraceCarrier`）展开成 `[TraceCarrier?]`，也能命中上式；用「去掉末位后是否仍可调用」排除。
        [] extends A
        ? MissingTraceCarrier
        : T[K]
      : MissingTraceCarrier
    : T[K];
};

/**
 * 端口 → 跨 Worker RPC 契约：每个方法末位追加必填 `TraceCarrier`（ADR-0317 §4）。端口（`UserSessionVerifier` 等）住各 context、
 * 不知道 trace；service binding 的类型与被调方 `WorkerEntrypoint` 都用这个形状。端口里的可选参数在契约里成为 `X | undefined`
 * 的必填位（末位之后不能再跟可选位），调用方由 `tracedClient` 按 `RpcArity` 补齐。
 */
export type WithTraceCarrier<T> = {
  [K in keyof T]: NonNullable<T[K]> extends (...args: infer A) => infer R
    ? (...args: [...A, trace: TraceCarrier]) => R
    : T[K];
};

/**
 * 端口每个方法的参数个数（可选参数也计入）：`tracedClient` 据此把 carrier 放进正确的末位（RPC stub 在运行期看不到形参个数）。
 * 写成字面量表，数错 / 漏方法由 tsc 拦。
 */
export type RpcArity<T> = {
  readonly [K in keyof T]-?: NonNullable<T[K]> extends (...args: infer A) => unknown
    ? Required<A>["length"]
    : never;
};

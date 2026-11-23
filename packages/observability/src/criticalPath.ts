/**
 * 交易关键路径 span（ADR-0317 §6，SIG-60）：名字、失败定义与 tag 白名单只在这里定一次。
 *
 * 纯 TS、零 SDK 运行时依赖：业务侧（shared-kernel 的 `/exchange` transport、server 路由、bot DO）只调
 * {@link traceCriticalPath}，真正开 span 的 tracer 由各运行时门（`/browser`、`/cloudflare`、`/react-native`）在 Sentry
 * 初始化后经 {@link installCriticalPathTracer} 装上；没装（未配 DSN、测试、本地）= 原样执行，零开销。
 *
 * 失败定义排除用户侧：HL 业务 reject、钱包拒签、用户放弃 / 过期都不算失败（span status `ok`，另带 `outcome` tag）；
 * 只有系统侧失败才置 `internal_error` 并带 `failure_kind`。SLO 的可用性 = 1 − 失败 span / 全部 span（`docs/agents/slo.md`）。
 */

/** 五条关键路径 span 的固定名字（前缀落在 `tracesSampler` 全采的 `trade.` / `funding.` / `bot.approval.` 里）。 */
export const CRITICAL_SPANS = {
  orderSubmit: "trade.order.submit",
  builderSign: "trade.sign.builder",
  agentApprove: "trade.sign.agent_approve",
  depositSubmit: "funding.deposit.submit",
  approvalSettle: "bot.approval.settle",
} as const;

export type CriticalSpanName = (typeof CRITICAL_SPANS)[keyof typeof CRITICAL_SPANS];

/** 系统侧失败的种类（`failure_kind` tag 白名单）。 */
export const FAILURE_KINDS = [
  /** 请求没拿到响应（断网、DNS、连接被重置）。 */
  "network",
  /** 超时。 */
  "timeout",
  /** 对端 5xx。 */
  "http_5xx",
  /** 对端非 2xx 的其余状态（4xx / 429）：HL 业务 reject 是 200 + `status: "err"`，不走这里。 */
  "http_4xx",
  /** 响应拿到了但形状不认识（非 JSON、缺 `status`）。 */
  "unparseable",
  /** 链上广播失败（RPC 拒收、nonce / gas 错误等非用户原因）。 */
  "broadcast",
  /** 我方代码抛出的其余异常。 */
  "internal",
] as const;

export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 用户侧结局（`outcome` tag 白名单）：都**不**算失败。 */
export const USER_OUTCOMES = [
  /** HL 明确拒绝（`status: "err"` 或订单状态里的 `error`：保证金不足、价格越界等）。 */
  "hl_reject",
  /** 钱包里用户拒签 / 取消。 */
  "user_rejected",
  /** 用户放弃（页面离开、请求被用户中止）。 */
  "abandoned",
  /** 用户钱包余额不够付 gas。 */
  "insufficient_funds",
  /** 审批过期。 */
  "expired",
] as const;

export type UserOutcome = (typeof USER_OUTCOMES)[number];

/** span 上允许出境的业务属性键（脱敏白名单同源，见 `scrub.ts`）。值只能是枚举或币种。 */
export const CRITICAL_SPAN_ATTRIBUTES = ["failure_kind", "outcome", "coin"] as const;

/** 一次关键路径调用的判定。 */
export type SpanVerdict =
  | { readonly kind: "ok" }
  | { readonly kind: "user"; readonly outcome: UserOutcome }
  | { readonly kind: "system"; readonly failure: FailureKind };

export const VERDICT_OK: SpanVerdict = Object.freeze({ kind: "ok" });

/** 判官：成功返回值与抛出的错误各自映射到判定。 */
export interface SpanJudge<T> {
  readonly onResult: (result: T) => SpanVerdict;
  readonly onError: (error: unknown) => SpanVerdict;
}

/** span 上可带的业务属性：只有币种（其余都由判定派生）。 */
export interface CriticalSpanAttributes {
  readonly coin?: string;
}

export interface CriticalPathTracer {
  trace<T>(
    name: CriticalSpanName,
    attributes: CriticalSpanAttributes,
    run: () => Promise<T>,
    judge: SpanJudge<T>,
  ): Promise<T>;
}

/** 未装 tracer 时：原样执行，不判定。 */
const PASSTHROUGH: CriticalPathTracer = { trace: (_name, _attributes, run) => run() };

let installed: CriticalPathTracer = PASSTHROUGH;

/** 运行时门在 Sentry 初始化后调；返回卸载函数（测试复原用）。 */
export function installCriticalPathTracer(tracer: CriticalPathTracer): () => void {
  const previous = installed;
  installed = tracer;
  return () => {
    installed = previous;
  };
}

/**
 * 在关键路径 span 里跑 `run`：结果与错误原样返回 / 抛出，判定只决定 span 的状态与 tag。
 * 判官自己抛错时按 `internal` 记，不影响业务结果。
 */
export function traceCriticalPath<T>(
  name: CriticalSpanName,
  attributes: CriticalSpanAttributes,
  run: () => Promise<T>,
  judge: SpanJudge<T>,
): Promise<T> {
  return installed.trace(name, attributes, run, judge);
}

/** 各 SDK 版本 span 的公共最小面（core 10 / 11 都有）。 */
export interface MinimalSpan {
  setStatus(status: { code: number; message?: string }): unknown;
  setAttribute(key: string, value: string): unknown;
}

/** 各 SDK 版本 `startSpan` 的公共最小面（`forceTransaction` core 8+ 都有）。 */
export type MinimalStartSpan = <R>(
  options: {
    name: string;
    op: string;
    attributes?: Record<string, string>;
    forceTransaction?: boolean;
  },
  callback: (span: MinimalSpan) => R,
) => R;

/** OTel / Sentry 的 span 状态码：1 = ok，2 = error。 */
const SPAN_STATUS_OK = 1;
const SPAN_STATUS_ERROR = 2;

function safeVerdict(decide: () => SpanVerdict): SpanVerdict {
  try {
    return decide();
  } catch {
    return { kind: "system", failure: "internal" };
  }
}

/** 把判定写到 span 上：系统失败 → `internal_error` + `failure_kind`；用户侧 → `ok` + `outcome`。 */
export function applyVerdict(span: MinimalSpan, verdict: SpanVerdict): void {
  switch (verdict.kind) {
    case "ok":
      span.setStatus({ code: SPAN_STATUS_OK });
      return;
    case "user":
      span.setStatus({ code: SPAN_STATUS_OK });
      span.setAttribute("outcome", verdict.outcome);
      return;
    case "system":
      span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
      span.setAttribute("failure_kind", verdict.failure);
  }
}

/** 由某个 SDK 的 `startSpan` 造 tracer（运行时门各自传自己的 `startSpan`：RN 钉 core 10，其余 core 11）。 */
export function createSentryCriticalPathTracer(startSpan: MinimalStartSpan): CriticalPathTracer {
  return {
    trace(name, attributes, run, judge) {
      const op = name.slice(0, name.lastIndexOf("."));
      return startSpan(
        {
          name,
          op,
          // 关键路径 span 多半挂在别的 span 下（http.server / DO RPC / pageload），`tracesSampler` 只对 root 跑，子 span
          // 跟父级采样（mainnet 0.1）。开成独立 segment：仍在同一 trace、`parent_span_id` 仍指父级，但采样重新经
          // `tracesSampler`，命中关键路径前缀全采——SLO 基于全量（SIG-45 review #2）。
          forceTransaction: true,
          ...(attributes.coin !== undefined && { attributes: { coin: attributes.coin } }),
        },
        async (span) => {
          try {
            const result = await run();
            applyVerdict(
              span,
              safeVerdict(() => judge.onResult(result)),
            );
            return result;
          } catch (error) {
            applyVerdict(
              span,
              safeVerdict(() => judge.onError(error)),
            );
            throw error;
          }
        },
      );
    },
  };
}

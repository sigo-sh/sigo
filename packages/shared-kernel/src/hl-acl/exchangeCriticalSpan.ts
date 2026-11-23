/**
 * `/exchange` 写请求的关键路径 span（ADR-0317 §6，SIG-60）：两壳经本包发出的下单与 agent / builder fee 授权，
 * 在 transport 层统一开 `trade.order.submit` / `trade.sign.agent_approve`，起止 = 请求发出 → 收到 HL 响应。
 *
 * 失败定义（排除用户侧）：
 * - 系统失败：没拿到响应（网络 / 超时）、HTTP 非 2xx、响应不是认识的形状。
 * - 用户侧（不算失败）：HL 业务 reject——顶层 `{"status":"err"}`，或 `order` 的每一条状态都是 `{ "error": … }`
 *   （保证金不足、价格越界等），`twapOrder` 的 `data.status.error`；用户中止请求。钱包拒签发生在签名阶段，请求根本不发，不进 span。
 * 响应形状以官方文档为准：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 *
 * span 只带枚举 tag（`failure_kind` / `outcome`），不带 action 内容。
 */
import { HttpRequestError, type IRequestTransport } from "@nktkas/hyperliquid";

import {
  CRITICAL_SPANS,
  traceCriticalPath,
  VERDICT_OK,
  type CriticalSpanName,
  type SpanJudge,
  type SpanVerdict,
} from "@sigla/observability";

/** 计入「下单」的 action：限价 / 市价 / 触发单都是 `order`，TWAP 是 `twapOrder`。改单、撤单不计。 */
const ORDER_ACTIONS = new Set(["order", "twapOrder"]);
/** 计入「agent 审批」的 action。 */
const AGENT_APPROVE_ACTIONS = new Set(["approveAgent", "approveBuilderFee"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** 按 `/exchange` 请求体的 `action.type` 选 span；不在关键路径上的 action 返回 `undefined`。 */
export function exchangeSpanNameOf(payload: unknown): CriticalSpanName | undefined {
  if (!isRecord(payload) || !isRecord(payload["action"])) return undefined;
  const type = payload["action"]["type"];
  if (typeof type !== "string") return undefined;
  if (ORDER_ACTIONS.has(type)) return CRITICAL_SPANS.orderSubmit;
  if (AGENT_APPROVE_ACTIONS.has(type)) return CRITICAL_SPANS.agentApprove;
  return undefined;
}

const UNPARSEABLE: SpanVerdict = { kind: "system", failure: "unparseable" };
const HL_REJECT: SpanVerdict = { kind: "user", outcome: "hl_reject" };

/** `{"status":"ok","response":{"type":"order","data":{"statuses":[…]}}}`：全部条目都是 error = HL 拒单。 */
function judgeOrderStatuses(statuses: unknown): SpanVerdict {
  if (!Array.isArray(statuses) || statuses.length === 0) return UNPARSEABLE;
  const allRejected = statuses.every(
    (entry) => isRecord(entry) && typeof entry["error"] === "string",
  );
  return allRejected ? HL_REJECT : VERDICT_OK;
}

/** 收到 HL 响应体（HTTP 2xx + JSON）后的判定。 */
export function judgeExchangeResponse(body: unknown): SpanVerdict {
  if (!isRecord(body)) return UNPARSEABLE;
  if (body["status"] === "err") return HL_REJECT;
  if (body["status"] !== "ok") return UNPARSEABLE;
  const response = body["response"];
  if (!isRecord(response)) return UNPARSEABLE;
  const data = response["data"];
  if (response["type"] === "order") {
    return isRecord(data) ? judgeOrderStatuses(data["statuses"]) : UNPARSEABLE;
  }
  if (response["type"] === "twapOrder") {
    const status = isRecord(data) ? data["status"] : undefined;
    if (!isRecord(status)) return UNPARSEABLE;
    return typeof status["error"] === "string" ? HL_REJECT : VERDICT_OK;
  }
  // approveAgent / approveBuilderFee 成功回 `{"type":"default"}`。
  return VERDICT_OK;
}

function causeName(error: Error): string | undefined {
  const cause: unknown = error.cause;
  return isRecord(cause) && typeof cause["name"] === "string" ? cause["name"] : undefined;
}

/** SDK `HttpTransport` 抛出的错误 → 判定。 */
export function judgeExchangeError(error: unknown): SpanVerdict {
  if (!(error instanceof HttpRequestError)) return { kind: "system", failure: "internal" };
  const status = error.response?.status;
  if (status !== undefined) {
    if (status >= 500) return { kind: "system", failure: "http_5xx" };
    if (status < 200 || status >= 300) return { kind: "system", failure: "http_4xx" };
    // 2xx 但不是 JSON（Content-Type 不对或解析失败）。
    return UNPARSEABLE;
  }
  if (causeName(error) === "TimeoutError") return { kind: "system", failure: "timeout" };
  if (causeName(error) === "AbortError") return { kind: "user", outcome: "abandoned" };
  return { kind: "system", failure: "network" };
}

const EXCHANGE_JUDGE: SpanJudge<unknown> = {
  onResult: judgeExchangeResponse,
  onError: judgeExchangeError,
};

/**
 * 给 `/exchange` transport 套关键路径 span：只拦 `exchange` 端点上 {@link exchangeSpanNameOf} 认得的 action，其余原样透传。
 * 结果与错误不变，判定只影响 span。
 */
export function withExchangeCriticalSpans<T extends IRequestTransport<"exchange">>(inner: T): T {
  return new Proxy(inner, {
    get(target, property, receiver) {
      if (property !== "request") return Reflect.get(target, property, receiver) as unknown;
      return <R>(endpoint: "exchange", payload: unknown, signal?: AbortSignal): Promise<R> => {
        const name = endpoint === "exchange" ? exchangeSpanNameOf(payload) : undefined;
        const send = () => target.request<R>(endpoint, payload, signal);
        if (name === undefined) return send();
        return traceCriticalPath(name, {}, send, EXCHANGE_JUDGE as SpanJudge<R>);
      };
    },
  });
}

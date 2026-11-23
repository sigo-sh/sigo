/**
 * HL `/exchange` order 回执的协议解读（perps / spot / outcome 共用的纯机制）。
 *
 * order action 的响应按腿给出 `response.data.statuses[i]`，每腿是以下之一：
 * `{resting:{oid}}` / `{filled:{oid,totalSz,avgPx}}` / `{error:string}`，或无 oid 的字符串受理态
 * （触发单等，`"success"` / `"waitingForFill"` / `"waitingForTrigger"`）。
 * 本模块只把 wire 形状翻译成判别联合，**零领域判断**：tag → 订单会话迁移 / 结果类型的映射
 * 归各 context 的 repository adapter（perps / spot / outcome 映射目前有分叉，统一属行为变更另议）。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 */

/** 官方文档与 SDK `OrderResponse` 列出的字符串受理态。 */
const HL_ORDER_ACK_STATUSES: ReadonlyArray<string> = [
  "success",
  "waitingForFill",
  "waitingForTrigger",
];

export type HlOrderStatus =
  /** 回执缺这一腿（statuses 短于提交腿数）或给了假值。 */
  | { readonly kind: "empty" }
  | { readonly kind: "resting"; readonly oid: number }
  | {
      readonly kind: "filled";
      readonly oid: number;
      readonly totalSz: string;
      readonly avgPx: string;
    }
  /** HL 逐腿拒绝，`message` 为 HL 原句。 */
  | { readonly kind: "error"; readonly message: string }
  /** 无 oid 的字符串受理态；`documented=false` 表示文档未列出的字符串。 */
  | { readonly kind: "acknowledged"; readonly status: string; readonly documented: boolean }
  /** 不符合任何已知形状（字段缺失 / 类型不对 / 未知对象）。 */
  | { readonly kind: "malformed"; readonly raw: unknown };

export function interpretHlOrderStatus(status: unknown): HlOrderStatus {
  if (!status) return { kind: "empty" };
  if (typeof status === "string") {
    return {
      kind: "acknowledged",
      status,
      documented: HL_ORDER_ACK_STATUSES.includes(status),
    };
  }
  if (!isRecord(status)) return { kind: "malformed", raw: status };
  const resting = status["resting"];
  if (isRecord(resting) && typeof resting["oid"] === "number") {
    return { kind: "resting", oid: resting["oid"] };
  }
  const filled = status["filled"];
  if (
    isRecord(filled) &&
    typeof filled["oid"] === "number" &&
    typeof filled["totalSz"] === "string" &&
    typeof filled["avgPx"] === "string"
  ) {
    return {
      kind: "filled",
      oid: filled["oid"],
      totalSz: filled["totalSz"],
      avgPx: filled["avgPx"],
    };
  }
  if (typeof status["error"] === "string") return { kind: "error", message: status["error"] };
  return { kind: "malformed", raw: status };
}

/**
 * 从 order 响应 body 读出逐腿 statuses；形状不符 → `undefined`。
 * SDK 遇到含 error 腿的 bulk ack 会抛 `ApiRequestError`，完整逐腿 statuses 仍在 `error.response`
 * ——调用方据此把「部分腿被拒」与「整单未受理」区分开。
 */
export function readHlOrderStatuses(body: unknown): ReadonlyArray<unknown> | undefined {
  if (!isRecord(body) || !isRecord(body["response"])) return undefined;
  const data = body["response"]["data"];
  if (!isRecord(data)) return undefined;
  const statuses = data["statuses"];
  return Array.isArray(statuses) ? statuses : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

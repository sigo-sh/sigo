import { ApiRequestError } from "@nktkas/hyperliquid";

import { interpretHlOrderStatus, readHlOrderStatuses } from "@sigla/shared-kernel";

export type ChaseSubmissionFailure =
  | { readonly status: "unknown" }
  | { readonly status: "rejected"; readonly reason: string; readonly requestSent?: boolean };

export type ChaseFailureDisposition =
  | { readonly kind: "retry" }
  | { readonly kind: "wait" }
  | { readonly kind: "stop"; readonly reason: string };

const POST_ONLY_RETRY_PREFIX = "Post only order would have";

/** Chase 提交失败三分诊；retry 只表示等下一次既有 1 秒 tick。 */
export function classifyChaseSubmissionFailure(
  failure: ChaseSubmissionFailure,
): ChaseFailureDisposition {
  if (failure.status === "unknown") return { kind: "wait" };
  if (
    failure.requestSent === false ||
    failure.reason.startsWith(POST_ONLY_RETRY_PREFIX) ||
    /(?:^|\D)429(?:\D|$)/.test(failure.reason)
  ) {
    return { kind: "retry" };
  }
  return { kind: "stop", reason: failure.reason };
}

/** 原句判据：HL 原始逐腿 `error` 字符串（无 SDK bulk-error 前缀）是否表示目标订单已是终态。 */
function isTerminalOrderMessage(message: string): boolean {
  return (
    /^Order\b/i.test(message) &&
    /(does not exist|not found|never placed|already canc(?:el|ell)ed|already filled)/i.test(message)
  );
}

/**
 * HL 表示目标订单已成交/已撤/从未存在时，cancel 本身按幂等成功处理。
 *
 * 优先读 `ApiRequestError.response` 的逐腿 `statuses[i].error`（SDK 真实抛出的形状，原句无
 * 前缀）；`error` 不是该类型时退回对 `.message` 做判断，并容忍 SDK bulk-error 的 `"<type> <i>: "`
 * 前缀（如 `cancel 0: Order was never placed…`，见 `getErrorMessage` 实测）——不能再要求原句必须
 * 以 "Order" 开头，否则这条路径在真实报错下恒假。
 */
export function isChaseOrderAlreadyTerminalError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    const statuses = readHlOrderStatuses(error.response);
    if (statuses) {
      return statuses.some((status) => {
        const interpreted = interpretHlOrderStatus(status);
        return interpreted.kind === "error" && isTerminalOrderMessage(interpreted.message);
      });
    }
  }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const unprefixed = message.replace(/^\S+ \d+: /, "");
  return isTerminalOrderMessage(unprefixed);
}

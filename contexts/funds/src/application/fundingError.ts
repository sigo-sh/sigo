import { classifyWalletError } from "@sigla/account/server";
import { hasHyperliquidResponseBody, isRateLimitRefusal } from "@sigla/shared-kernel";

export type FundingErrorKind =
  | "userRejected"
  | "chainSwitchFailed"
  | "gasFeeChanged"
  | "insufficientGasFunds"
  /** HL 明确业务拒绝（`status:"err"`）：壳透出 `hyperliquidRejectionMessage` 原文。 */
  | "exchangeRejected"
  /** HL 429 限流：请求未进业务处理，可稍后重试。 */
  | "rateLimited"
  | "unknown";

interface FundingErrorSignals {
  readonly codes: ReadonlySet<unknown>;
  readonly messages: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readFundingErrorSignals(error: unknown): FundingErrorSignals {
  const codes = new Set<unknown>();
  const messages: string[] = [];
  const pending: unknown[] = [error];
  const visited = new Set<object>();

  while (pending.length > 0 && visited.size < 8) {
    const current = pending.shift();
    if (typeof current === "string") {
      messages.push(current);
      continue;
    }
    if (!isRecord(current) || visited.has(current)) continue;

    visited.add(current);
    codes.add(current["code"]);
    if (typeof current["message"] === "string") messages.push(current["message"]);
    pending.push(current["cause"], current["data"], current["error"]);
  }

  return { codes, messages };
}

/** 沿 `cause` 链（`UserSignedWriteError` / `WithdrawWriteError` 包装后原错在 cause 上）找满足判据的一层。 */
function someInCauseChain(error: unknown, predicate: (candidate: unknown) => boolean): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && isRecord(current); depth += 1) {
    if (predicate(current)) return true;
    current = current["cause"];
  }
  return false;
}

/** 资金写路径的闭合错误语义；壳只按 kind 映射固定安全文案。 */
export function classifyFundingError(error: unknown): FundingErrorKind {
  if (classifyWalletError(error) === "chainSwitchFailed") return "chainSwitchFailed";
  const signals = readFundingErrorSignals(error);
  if (signals.codes.has(4001)) return "userRejected";

  const normalizedMessage = signals.messages.join(" ").toLowerCase();
  if (
    normalizedMessage.includes("max fee per gas less than block base fee") ||
    normalizedMessage.includes("fee cap less than block base fee")
  ) {
    return "gasFeeChanged";
  }
  if (normalizedMessage.includes("insufficient funds for gas")) return "insufficientGasFunds";
  if (someInCauseChain(error, hasHyperliquidResponseBody)) return "exchangeRejected";
  if (someInCauseChain(error, isRateLimitRefusal)) return "rateLimited";
  return "unknown";
}

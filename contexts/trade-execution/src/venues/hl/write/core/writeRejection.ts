import { classifyReject } from "@sigla/perps/server";

import type { HlOrderErrorCode } from "../../protocol/hlOrderProtocol";

/**
 * 整单被拒的 HL 原句 → 可操作码 + 给模型的说明（perps `classifyReject`，与 App 下单同一份分类）。撤单 / 改单 / 仓位止盈止损共用；
 * 下单另有逐腿的 `resultOfRejection`（`hlOrderOutcome.ts`）。
 */
export function rejectionOf(message: string): {
  readonly error: Extract<
    HlOrderErrorCode | "connector_rate_limited",
    "delegation_invalid" | "action_expired" | "connector_rate_limited" | "order_rejected"
  >;
  readonly text: string;
} {
  const reason = classifyReject(message);
  switch (reason.kind) {
    case "apiWalletMissing":
      return {
        error: "delegation_invalid",
        text: "Hyperliquid no longer recognises the bot's trading key. Ask the user to turn bot trading on again on their phone (Bot settings › Trading).",
      };
    case "actionExpired":
      return {
        error: "action_expired",
        text: "the request expired before Hyperliquid processed it. It is safe to retry.",
      };
    case "rateLimited":
      return {
        error: "connector_rate_limited",
        text: "Hyperliquid is rate limiting. Try again shortly.",
      };
    default:
      return { error: "order_rejected", text: `"${message.slice(0, 200)}"` };
  }
}

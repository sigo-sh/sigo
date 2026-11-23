import type { WriteDenialCode } from "../../../../domain/calculators/write/writePolicyGate";
import type { HlOrderQuote } from "../../protocol/hlOrderProtocol";

/** 闸拒绝码 → 给模型的英文说明（「为什么没做、下一步怎么办」）。`quote` = 下单 / 平仓的报价；撤单没有（null）。 */
export function denialMessage(code: WriteDenialCode, quote: HlOrderQuote | null): string {
  switch (code) {
    case "price_protection":
      if (quote?.breakoutTriggerPx !== undefined)
        return `the limit price ${quote.price} is ${quote.adverseDeviationPct}% worse than the breakout trigger ${quote.breakoutTriggerPx}, beyond the price protection.`;
      return quote === null
        ? "the price is beyond the price protection."
        : `the limit price ${quote.price} is ${quote.adverseDeviationPct}% worse than the mark price ${quote.markPx}, beyond the price protection. Ask the user to confirm a closer price.`;
    case "below_min_notional":
      return `the order value${quote === null ? "" : ` $${quote.notionalUsd}`} is below Hyperliquid's $10 minimum.`;
    case "market_not_allowed":
      return "this market is not in the user's allowed list for bot trading.";
    case "price_moved":
      return `the mark price moved${quote === null ? "" : ` to ${quote.markPx}`}, beyond the price protection since the user saw the card. Suggest placing it again at the current price.`;
    case "leverage_above_limit":
      return `the market's leverage${quote?.leverage == null ? "" : ` ${String(quote.leverage)}x`} is above the user's bot trading limit.`;
    case "kill_switch":
      return "the user has stopped all bot trading (kill switch). Do not retry; only the user can turn bot trading back on, from their phone.";
    case "forbidden_action":
      return "this action is never allowed for the bot.";
    case "daily_action_budget":
      return "the bot has used today's trading action budget (resets at 00:00 UTC). Do not retry today; the user can raise the budget on their phone.";
    case "minute_action_limit":
      return "the bot hit its per-minute trading action limit. Wait a minute before trying again.";
    case "daily_loss_limit":
      return "the account's loss over the last 24 hours reached the user's daily loss limit, so the bot cannot open new positions. Reduce-only orders are still allowed.";
    case "daily_loss_unknown":
      return "the account's 24-hour PnL could not be read from Hyperliquid, so the daily loss limit could not be checked. Try again shortly.";
  }
}

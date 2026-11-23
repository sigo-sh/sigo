// 开实盘流程的文案（SIGLA-2053，钉稿 `mobile-live-start`）：清单外原因、启动失败的一行原因、主账户标签、两个 ⓘ 的说明。检查行的文案在
// `liveStartRows.tsx`。判定与数字都在 strategy 后端（`LiveStartReport`），这里只挑文案与格式化。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { shortenAddress } from "@sigla/shared-kernel";
import type { LiveStartReason, LiveStartReport, StrategyErrorInfo } from "@sigla/strategy";

import type { StrategyInfoTopic } from "../StrategyInfo";

/** 主账户一行：缩写地址 · 网络。 */
export function accountLabel(
  i18n: I18n,
  account: NonNullable<LiveStartReport["facts"]["account"]>,
): string {
  const network = account.network === "mainnet" ? i18n._(msg`Mainnet`) : i18n._(msg`Testnet`);
  return `${shortenAddress(account.masterAddress)} · ${network}`;
}

/** 清单外挡启动的原因，一条一行。 */
export function liveStartProblem(i18n: I18n, problem: LiveStartReason): string {
  switch (problem.code) {
    case "bot_unavailable":
      return i18n._(msg`Couldn’t reach your bots. Try again in a moment.`);
    case "account_unavailable":
      // SIG-221：只是读额度用完时带 `retryAfter`，说忙、给秒数
      return problem.retryAfter === undefined
        ? i18n._(msg`Couldn’t read your Hyperliquid account. Try again in a moment.`)
        : i18n._(
            msg({
              message: `Hyperliquid is busy. Try again in ${ph({ seconds: problem.retryAfter })}s.`,
            }),
          );
    case "network_mismatch":
      return i18n._(msg`Bot trading is set up on a different network.`);
    case "master_address_missing":
      return i18n._(msg`Bot trading isn’t linked to a main account. Turn it on again.`);
    case "no_market_data":
      // SIG-220：归档落后，不是没有这个币
      return problem.archiveStale === true
        ? i18n._(msg`Market data is behind. Try again in a moment.`)
        : i18n._(msg`There’s no market data for this coin yet.`);
    case "leverage_exceeds_market":
      return i18n._(msg`The leverage is above this market’s limit.`);
    default:
      return i18n._(msg`Something needs attention before you can go live.`);
  }
}

/**
 * 开实盘没开成的一行原因（错误码 = 后端拒绝原因里的第一条；错误先经 `readStrategyError`（`@sigla/strategy/shell`） 判别）。除了设完杠杆才存不下，
 * 都还没交易。
 */
export function liveStartFailure(i18n: I18n, info: StrategyErrorInfo): string {
  switch (info.code) {
    case "set_leverage_failed":
      return i18n._(msg`Leverage wasn’t set. Nothing was traded.`);
    case "storage_failed":
      return i18n._(msg`The deployment couldn’t be saved. Nothing was traded. Try again.`);
    case "script_failed":
      return i18n._(msg`The strategy failed while warming up. Nothing was traded.`);
    case "insufficient_usdc":
      return i18n._(msg`Your available balance is below the initial capital. Nothing was traded.`);
    case "order_notional_exceeded":
      return i18n._(
        msg`Initial capital × leverage is over your per-order limit. Nothing was traded.`,
      );
    case "leverage_exceeded":
      return i18n._(msg`The leverage is over your limit. Nothing was traded.`);
    case "approval_not_auto":
      return i18n._(msg`Set approval to Auto first. Nothing was traded.`);
    case "delegation_inactive":
    case "delegation_expiring":
      return i18n._(msg`Turn on or renew bot trading first. Nothing was traded.`);
    case "kill_switch":
      return i18n._(msg`Bot trading is stopped. Resume it first. Nothing was traded.`);
    case "position_exists":
    case "open_orders_exist":
      return i18n._(msg`Close your position and orders on this coin first. Nothing was traded.`);
    case "live_deployment_exists":
      return i18n._(msg`Another live deployment runs on this coin. Nothing was traded.`);
    case "backtest_required":
      return i18n._(
        msg`Backtest this version on the same coin and timeframe first. Nothing was traded.`,
      );
    case "drawdown_required":
    case "drawdown_out_of_range":
      return i18n._(msg`Set a drawdown cap between 5% and 90%.`);
    case "quota_exceeded":
      return i18n._(msg`All active deployment slots are in use. Stop one to start another.`);
    case "bot_unavailable":
      return i18n._(msg`Couldn’t reach your bots. Nothing was traded.`);
    case "account_unavailable":
      return i18n._(msg`Couldn’t read your Hyperliquid account. Nothing was traded.`);
    case "ACCOUNT_READ_BUSY":
      return info.retryAfterSeconds === null
        ? i18n._(msg`Hyperliquid is busy. Nothing was traded. Try again in a moment.`)
        : i18n._(
            msg({
              message: `Hyperliquid is busy. Nothing was traded. Try again in ${ph({ seconds: info.retryAfterSeconds })}s.`,
            }),
          );
    case "network_mismatch":
    case "master_address_missing":
      return i18n._(msg`Bot trading isn’t set up for this account. Nothing was traded.`);
    case "no_market_data":
      return info.archiveStale
        ? i18n._(msg`Market data is behind. Nothing was traded. Try again in a moment.`)
        : i18n._(msg`This market can’t be traded with this setup. Nothing was traded.`);
    case "leverage_exceeds_market":
      return i18n._(msg`This market can’t be traded with this setup. Nothing was traded.`);
    case "phone_only":
      return i18n._(msg`Go live from your phone.`);
    case "live_disabled":
      return i18n._(msg`Live trading isn’t open yet.`);
    case "NETWORK_ERROR":
      return i18n._(msg`Couldn’t reach Sigla. Check your connection and try again.`);
    default:
      return i18n._(msg`Something changed since the checks. Nothing was traded.`);
  }
}

export type LiveStartInfoTopic = "live" | "drawdown";

/**
 * 开实盘流程里的 ⓘ（2026-11-18 策略 UI 评审第 4 批：全流程只留两个）：检查步身份卡旁「上真钱意味着什么」（真钱、经 Bot 委托下单、
 * 离场单与保护止损挂在交易所、和回测的口径差），设置步回撤上限（实盘必填）。其余要点写成页面上的一行小字。
 */
export function liveStartInfo(i18n: I18n, topic: LiveStartInfoTopic): StrategyInfoTopic {
  switch (topic) {
    case "live":
      return {
        title: i18n._(msg`Going live`),
        description: i18n._(
          msg`This strategy places real orders on your Hyperliquid account through your bot, within your trading limits, and you can lose money. Its exit orders stay on Hyperliquid, with a safety stop at your drawdown cap. Live results can differ from the backtest: exits trigger on the mark price, market stops can fill up to 10% from the trigger price, and market orders can fill only partly.`,
        ),
      };
    case "drawdown":
      return {
        title: i18n._(msg`Drawdown cap`),
        description: i18n._(
          msg`When equity falls this far from its highest point, the strategy closes its position and stops. Required for live, between 5% and 90%.`,
        ),
      };
  }
}

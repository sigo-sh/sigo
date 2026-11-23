// 部署页（SIGLA-1882，稿 `web-deployment`）的状态文案：页头状态胶囊的原因、暂停 / 停止横幅（标题 · 一句 · ⓘ 要点 · 去处）、没有仓位时
// 那一句。照稿的 web 文案（spec Q1）；稿上依赖缺数据的几处（连续被拒次数、kill switch、开仓单明细、停止时平仓还是保留）按大佬裁决
// 改成通用说法。数字从部署与事件里取，不编造。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import {
  formatChartDate,
  formatClockTime,
  formatOfficialQuote,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";
import type { Deployment, DeploymentEvent, PauseReason } from "@sigla/strategy";
import {
  isRiskLimitRejection,
  latestEvent,
  marketDataWait,
  STOP_REASON,
} from "@sigla/strategy/shell";

import { pnlTone } from "@/platform/strategy/strategyDisplay";

type EventOf<K extends DeploymentEvent["kind"]> = Extract<DeploymentEvent, { kind: K }>;

/** 回撤上限（%）：照用户填的位数，不补零（「20」而不是「20.00」）。 */
export function capLabel(cap: string): string {
  return withThousands(safeBN(cap).toFixed());
}

/** 「Long 0.042 BTC」：方向、数量、币一句话。 */
export function positionLabel(
  i18n: I18n,
  direction: "long" | "short",
  size: string,
  coin: string,
): string {
  const amount = withThousands(size);
  return direction === "long"
    ? i18n._(msg({ message: `Long ${ph({ amount })} ${ph({ coin })}` }))
    : i18n._(msg({ message: `Short ${ph({ amount })} ${ph({ coin })}` }));
}

/** 杠杆一律逐仓（引擎与实盘都只开逐仓）。 */
export function leverageLabel(i18n: I18n, leverage: number): string {
  return i18n._(msg({ message: `${ph({ leverage })}x isolated` }));
}

/** 页头状态胶囊「Paused · <原因>」的原因（照稿，与列表 / 策略页的短句不同）。 */
const PAUSE_LINE: Readonly<Record<PauseReason, MessageDescriptor>> = {
  user: msg`You paused it`,
  errors: msg`Script errors in a row`,
  rejections: msg`Orders rejected in a row`,
  dormant: msg`App not opened for 30 days`,
  drift: msg`Position changed outside the strategy`,
  delegation_expiring: msg`Delegation expires within 24h`,
  delegation_revoked: msg`Delegation revoked`,
  kill_switch: msg`Bot trading stopped (kill switch)`,
  unknown: msg`Order result unknown`,
};

/** 暂停原因的一句（页头胶囊、Events 里的「Paused」行）；连续出错带次数（有的话）。 */
export function pauseReasonLine(
  i18n: I18n,
  reason: PauseReason,
  errorCount: number | null,
): string {
  if (reason === "errors" && errorCount !== null && errorCount > 1) {
    return i18n._(msg({ message: `${ph({ count: errorCount })} script errors in a row` }));
  }
  return i18n._(PAUSE_LINE[reason]);
}

/** 页头状态胶囊的原因：运行中没有；停止给停止原因。 */
export function statusReason(i18n: I18n, deployment: Deployment): string | null {
  if (deployment.status === "paused" && deployment.pauseReason !== null) {
    return pauseReasonLine(i18n, deployment.pauseReason, deployment.consecutiveErrors);
  }
  if (deployment.status === "stopped" && deployment.stopReason !== null) {
    return i18n._(STOP_REASON[deployment.stopReason]);
  }
  return null;
}

/** 被拒的原因：交易所拒单带 HL 原话；风控闸拒带限额代码，换成一句话。 */
export function rejectionReason(i18n: I18n, reasons: readonly string[]): string {
  return isRiskLimitRejection(reasons)
    ? i18n._(msg`blocked by your trading limits`)
    : reasons.join(" · ");
}

export type BannerTone = "warning" | "destructive" | "muted";

/** 横幅上的去处：看出错（切到 Events）、去交易页、去 Bot 设置。 */
export type BannerLink = "events" | "trade" | "bot_settings";

export interface StatusBanner {
  readonly tone: BannerTone;
  readonly title: string;
  readonly body: string | null;
  /** ⓘ 里的要点；空 = 不放 ⓘ。 */
  readonly tips: readonly string[];
  readonly links: readonly BannerLink[];
}

function pausedBanner(
  i18n: I18n,
  deployment: Deployment,
  reason: PauseReason,
  events: readonly DeploymentEvent[],
  lastErrorClose: number | null,
): StatusBanner | null {
  const live = deployment.mode === "live";
  switch (reason) {
    case "user":
      return {
        tone: "warning",
        title: i18n._(msg`You paused this deployment`),
        body: live
          ? i18n._(msg`No new orders. Position and exit orders stay on Hyperliquid.`)
          : i18n._(msg`Script paused. Position and exit orders stay active.`),
        tips: live
          ? [i18n._(msg`Unfilled entry orders were canceled.`), i18n._(msg`Resume on your phone.`)]
          : [i18n._(msg`Funding still settles while paused.`)],
        links: [],
      };
    case "errors": {
      const count = deployment.consecutiveErrors;
      const last = latestEvent(events, "error");
      const close = lastErrorClose === null ? null : formatClockTime(lastErrorClose, i18n.locale);
      const line = last?.error.location?.line ?? null;
      return {
        tone: "warning",
        title:
          count > 1
            ? i18n._(msg({ message: `Paused after ${ph({ count })} script errors in a row` }))
            : i18n._(msg`Paused after script errors in a row`),
        body:
          close === null
            ? null
            : line === null
              ? i18n._(msg({ message: `Last error at the ${ph({ close })} close` }))
              : i18n._(
                  msg({
                    message: `Last error at the ${ph({ close })} close · line ${ph({ line })}`,
                  }),
                ),
        tips: [
          ...(last === null ? [] : [last.error.message]),
          i18n._(msg`Fix it in a new version, then switch to it.`),
        ],
        links: ["events"],
      };
    }
    case "rejections": {
      const last = latestEvent(events, "rejected_signal");
      return {
        tone: "warning",
        title: i18n._(msg`Paused after orders were rejected in a row`),
        body:
          last === null
            ? null
            : i18n._(
                msg({
                  message: `Last rejection: ${ph({ reason: rejectionReason(i18n, last.reasons) })}.`,
                }),
              ),
        tips: [
          i18n._(msg`Each signal was skipped.`),
          i18n._(msg`Check your balance and trading limits.`),
          i18n._(msg`Then resume on your phone.`),
        ],
        links: ["bot_settings"],
      };
    }
    case "dormant":
      return {
        tone: "warning",
        title: i18n._(msg`Paused: app not opened for 30 days`),
        body: i18n._(msg`Position and exit orders kept running.`),
        tips: [
          i18n._(msg`Paper deployments pause after 30 days without opening Sigla.`),
          i18n._(msg`Resume when you’re ready.`),
        ],
        links: [],
      };
    case "delegation_expiring":
      return {
        tone: "warning",
        title: i18n._(msg`Paused: delegation expires within 24 hours`),
        body: i18n._(msg`Renew the delegation on your phone, then resume.`),
        tips: [
          i18n._(msg`Unfilled entry orders were canceled while the key still worked.`),
          i18n._(msg`Position and exit orders stay on Hyperliquid.`),
        ],
        links: [],
      };
    // 照稿 web-deployment「paused-killswitch」；稿里「撤单也被拦、开仓单还挂着」是 SIGLA-2051 之前的行为，现在开仓单已撤
    case "kill_switch":
      return {
        tone: "warning",
        title: i18n._(msg`Paused: bot trading is stopped`),
        body: i18n._(msg`Turn bot trading back on, then resume on your phone.`),
        tips: [
          i18n._(msg`Stop bot trading is on in Bot settings.`),
          i18n._(msg`Unfilled entry orders were canceled.`),
          i18n._(msg`Your position and exit orders are untouched.`),
        ],
        links: ["bot_settings"],
      };
    case "delegation_revoked":
      return {
        tone: "destructive",
        title: i18n._(msg`Paused: delegation revoked`),
        body: i18n._(msg`Cancel any open entry orders yourself from Trade.`),
        tips: [
          i18n._(msg`Sigla can’t cancel orders for you anymore.`),
          i18n._(msg`Exit orders stay on Hyperliquid and keep protecting the position.`),
        ],
        links: ["trade"],
      };
    case "unknown": {
      const last = latestEvent(events, "live_unknown");
      return {
        tone: "warning",
        title: i18n._(msg`Paused: order result unknown`),
        body: i18n._(msg`Checking your fills. Resume once it’s settled.`),
        tips: [
          last === null
            ? i18n._(msg`Hyperliquid didn’t confirm an order.`)
            : i18n._(
                msg({
                  message: `Hyperliquid didn’t confirm the ${ph({ time: formatClockTime(last.time, i18n.locale) })} order.`,
                }),
              ),
        ],
        links: [],
      };
    }
    // 仓位偏差有自己的卡片
    case "drift":
      return null;
  }
}

function stoppedBanner(
  i18n: I18n,
  deployment: Deployment,
  events: readonly DeploymentEvent[],
): StatusBanner | null {
  const live = deployment.mode === "live";
  const { stoppedAt } = deployment;
  const when =
    stoppedAt === null ? "—" : formatChartDate(stoppedAt, i18n.locale, { withTime: true });
  const clock = stoppedAt === null ? "—" : formatClockTime(stoppedAt, i18n.locale);
  const price = formatOfficialQuote(deployment.lastClose);
  switch (deployment.stopReason) {
    case "user":
      // 实盘停止时平仓还是保留没有记录（D8），这里只说两种情况都成立的话
      return {
        tone: "muted",
        title: i18n._(msg({ message: `You stopped this deployment on ${ph({ when })}` })),
        body: live
          ? i18n._(
              msg`Unfilled entry orders were canceled. Anything left on Hyperliquid is yours to manage.`,
            )
          : i18n._(msg`Stopped at the latest 15m close. Any open position was closed.`),
        tips: live ? [i18n._(msg`Manage any remaining position from Trade.`)] : [],
        links: live ? ["trade"] : [],
      };
    case "drawdown": {
      const cap = deployment.maxDrawdownPct === null ? "—" : capLabel(deployment.maxDrawdownPct);
      return {
        tone: "warning",
        title: i18n._(msg`Stopped: drawdown limit reached`),
        body: live
          ? i18n._(
              msg({
                message: `Equity fell ${ph({ cap })}% from its peak at the ${ph({ when })} close.`,
              }),
            )
          : i18n._(
              msg({
                message: `Equity fell ${ph({ cap })}% from its peak; closed at the ${ph({ clock })} close.`,
              }),
            ),
        tips: live
          ? [
              i18n._(msg`Anything left over is now yours to manage.`),
              i18n._(msg`That includes the position, open orders and exit orders.`),
            ]
          : [],
        links: live ? ["trade"] : [],
      };
    }
    case "liquidated": {
      const liquidation = events.find(
        (event): event is EventOf<"trade"> =>
          event.kind === "trade" && event.trade.exitTrigger === "liquidation",
      );
      const direction = liquidation?.trade.direction ?? null;
      return {
        tone: "destructive",
        title: i18n._(msg`Stopped: position liquidated`),
        body: live
          ? i18n._(msg({ message: `Liquidated at ${ph({ price })} on ${ph({ when })}.` }))
          : direction === "long"
            ? i18n._(
                msg({ message: `Paper long liquidated at ${ph({ price })} on ${ph({ when })}.` }),
              )
            : direction === "short"
              ? i18n._(
                  msg({
                    message: `Paper short liquidated at ${ph({ price })} on ${ph({ when })}.`,
                  }),
                )
              : i18n._(
                  msg({
                    message: `Paper position liquidated at ${ph({ price })} on ${ph({ when })}.`,
                  }),
                ),
        tips: [i18n._(msg`With isolated margin, only this position’s margin was lost.`)],
        links: [],
      };
    }
    case null:
      return null;
  }
}

/** 最近一次脚本出错那根 K 线的时刻（它的收盘 = 这一刻对齐后的下一个收盘，经 `nextCandleCloseOf` 算）；没出过错为 null。 */
export function lastErrorBarTime(events: readonly DeploymentEvent[]): number | null {
  const last = latestEvent(events, "error");
  return last === null ? null : (last.error.barTime ?? last.time);
}

/** 运行中卡在等行情（SIG-220）：下一根迟迟没到，信号暂停求值，到了自动接着跑。 */
function waitingBanner(i18n: I18n): StatusBanner {
  return {
    tone: "muted",
    title: i18n._(msg`Waiting for market data`),
    body: i18n._(msg`The next candle hasn’t arrived yet. It picks up again once it does.`),
    tips: [
      i18n._(
        msg`Nothing is evaluated or traded while it waits. Your position and exit orders stay in place.`,
      ),
    ],
    links: [],
  };
}

/**
 * 暂停 / 停止时的横幅，运行中卡在等行情时的横幅；其余运行中、仓位偏差（有自己的卡片）为 null。`lastErrorClose` = 最近一次出错那根的收盘时刻
 *（`nextCandleCloseOf(interval, lastErrorBarTime(events))`），连续出错暂停的横幅用。
 */
export function statusBanner(
  i18n: I18n,
  deployment: Deployment,
  events: readonly DeploymentEvent[],
  lastErrorClose: number | null,
): StatusBanner | null {
  if (deployment.status === "paused") {
    return deployment.pauseReason === null
      ? null
      : pausedBanner(i18n, deployment, deployment.pauseReason, events, lastErrorClose);
  }
  if (deployment.status === "stopped") return stoppedBanner(i18n, deployment, events);
  return marketDataWait(deployment, events) === null ? null : waitingBanner(i18n);
}

/** 没有仓位时仓位卡上的一句：强平 / 触到回撤上限 / 模拟停止各有说法；运行中、实盘用户停止（平没平没记录）不说。 */
export function flatPositionNote(i18n: I18n, deployment: Deployment): string | null {
  if (deployment.status !== "stopped") return null;
  switch (deployment.stopReason) {
    case "liquidated":
      return i18n._(
        msg({
          message: `Liquidated at ${ph({ price: formatOfficialQuote(deployment.lastClose) })}`,
        }),
      );
    case "drawdown":
      return deployment.stoppedAt === null
        ? null
        : i18n._(
            msg({
              message: `Closed at the ${ph({ clock: formatClockTime(deployment.stoppedAt, i18n.locale) })} close`,
            }),
          );
    case "user":
      return deployment.mode === "paper" ? i18n._(msg`Closed at the latest 15m close`) : null;
    case null:
      return null;
  }
}

/** 未实现盈亏 / 收益的副值色调：按正负取 long / short，零为 muted（Performance 的 Return 格同用）。 */
export function statTone(value: string): "long" | "short" | "muted" {
  const tone = pnlTone(value);
  return tone === "text-long" ? "long" : tone === "text-short" ? "short" : "muted";
}

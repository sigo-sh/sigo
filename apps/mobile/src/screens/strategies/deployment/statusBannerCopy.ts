// 部署页（SIGLA-1884，稿 `mobile-deployment`）的状态横幅文案：暂停 / 停止原因各一行（页面只留一行，完整说明进 ⓘ），恢复受阻时
// 屏底的一句。数字从部署本身取（币、周期、回撤上限、时间），不编造。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import type { Deployment, DeploymentEvent, ResumeGate, StrategyErrorInfo } from "@sigla/strategy";
import { isRiskLimitRejection, marketDataWait } from "@sigla/strategy/shell";

import type { CalloutTone } from "../../../ui";

export interface StatusBanner {
  readonly tone: CalloutTone;
  readonly title: string;
  /** 横幅上的一行。 */
  readonly body: string;
  /** 点 ⓘ 看的完整说明。 */
  readonly detail: string;
  /** 横幅上的去处（处理仓位偏差 / 续期委托 / 解除 kill switch / 去交易页）与它的字。 */
  readonly action: BannerAction | null;
}

export interface BannerAction {
  readonly kind: "review_drift" | "bot_trading" | "trading_limits" | "trade";
  readonly label: string;
}

/** 最近一次求值出错（新的在前的事件里第一条）。 */
function lastError(events: readonly DeploymentEvent[]) {
  const found = events.find((event) => event.kind === "error");
  return found?.kind === "error" ? found.error : null;
}

export function statusBanner(
  i18n: I18n,
  deployment: Deployment,
  events: readonly DeploymentEvent[],
): StatusBanner | null {
  const live = deployment.mode === "live";
  const { coin } = deployment.config;
  if (deployment.status === "paused") {
    switch (deployment.pauseReason) {
      case "user":
        return {
          tone: "neutral",
          title: i18n._(msg`You paused it`),
          body: live
            ? i18n._(msg`Position and exit orders stay on Hyperliquid.`)
            : i18n._(msg`Position and exit orders stay in place.`),
          detail: live
            ? i18n._(
                msg`Unfilled entry orders were cancelled. Your position and its exit orders stay on Hyperliquid, and the drawdown cap is still checked at each close.`,
              )
            : i18n._(
                msg`The script isn’t running. Your position, its stop and take-profit orders, and funding carry on as usual.`,
              ),
          action: null,
        };
      case "errors": {
        const error = lastError(events);
        const where =
          error?.location === null || error === null
            ? null
            : i18n._(msg({ message: `Line ${ph({ line: error.location.line })}` }));
        const body =
          error === null
            ? i18n._(msg`The script kept failing.`)
            : [where, error.message].filter(Boolean).join(": ");
        return {
          tone: "warning",
          title: i18n._(
            msg({
              message: `${ph({ count: deployment.consecutiveErrors })} script errors in a row`,
            }),
          ),
          body,
          detail: i18n._(
            msg({
              message: `Last error: ${ph({ error: body })} Fix the script and switch to the new version, or resume to try again.`,
            }),
          ),
          action: null,
        };
      }
      case "rejections": {
        // 同 web：看最近一条 rejected_signal——原因全是风控限额代码 = 被自己的交易限额挡下，去 Trading limits；否则是交易所拒单（带 HL 原话）
        const found = events.find((event) => event.kind === "rejected_signal");
        const reasons = found?.kind === "rejected_signal" ? found.reasons : [];
        if (isRiskLimitRejection(reasons)) {
          return {
            tone: "warning",
            title: i18n._(msg`Orders rejected in a row`),
            body: i18n._(msg`Your trading limits blocked the last orders.`),
            detail: i18n._(
              msg`Your bot trading limits blocked this deployment’s orders several times in a row. Raise them in Trading limits, then resume.`,
            ),
            action: { kind: "trading_limits", label: i18n._(msg`Trading limits`) },
          };
        }
        return {
          tone: "warning",
          title: i18n._(msg`Orders rejected in a row`),
          body: i18n._(msg`Hyperliquid rejected the last orders.`),
          detail:
            reasons.length === 0
              ? i18n._(
                  msg`Hyperliquid rejected this deployment’s orders several times in a row, often for lack of margin. Free up margin, then resume.`,
                )
              : i18n._(
                  msg({
                    message: `Hyperliquid rejected this deployment’s orders several times in a row. Last rejection: ${ph({ reason: reasons.join(" · ") })}. Fix that, then resume.`,
                  }),
                ),
          action: null,
        };
      }
      case "dormant":
        return {
          tone: "warning",
          title: i18n._(msg`App not opened for 30 days`),
          body: i18n._(msg`Resume to continue from the next close.`),
          detail: i18n._(
            msg`Paper deployments pause when Sigla hasn’t been opened for 30 days. Resume to continue from the next close.`,
          ),
          action: null,
        };
      case "drift":
        return {
          tone: "warning",
          title: i18n._(msg`Position changed outside the strategy`),
          body: i18n._(
            msg({
              message: `Your ${ph({ coin })} position no longer matches this deployment.`,
            }),
          ),
          detail: i18n._(
            msg({
              message: `Your ${ph({ coin })} position on Hyperliquid no longer matches what this deployment recorded. Choose how to continue before resuming.`,
            }),
          ),
          action: { kind: "review_drift", label: i18n._(msg`Review position`) },
        };
      case "delegation_expiring":
        return {
          tone: "warning",
          title: i18n._(msg`Bot trading ends within 24h`),
          body: i18n._(msg`Position and exit orders stay on Hyperliquid.`),
          detail: i18n._(
            msg`We paused this deployment and cancelled its unfilled entry orders while bot access still works. Your position and exit orders stay on Hyperliquid. Renew bot trading to resume.`,
          ),
          action: { kind: "bot_trading", label: i18n._(msg`Bot trading`) },
        };
      // 照稿 mobile-deployment「paused-killswitch」：开仓单已撤（SIGLA-2051），按钮去 Trading limits 页顶部的开关解除（SIGLA-2343）
      case "kill_switch":
        return {
          tone: "warning",
          title: i18n._(msg`Bot trading stopped (kill switch)`),
          body: i18n._(msg`Position and exit orders stay on Hyperliquid.`),
          detail: i18n._(
            msg`Every live deployment pauses when bot trading is stopped. Unfilled entry orders were cancelled; your position and exit orders stay on Hyperliquid. Turn bot trading back on, then resume.`,
          ),
          action: { kind: "trading_limits", label: i18n._(msg`Trading limits`) },
        };
      case "delegation_revoked":
        return {
          tone: "short",
          title: i18n._(msg`Bot trading ended`),
          body: i18n._(
            msg({
              message: `Cancel open entry orders yourself on ${ph({ coin })} trade.`,
            }),
          ),
          detail: i18n._(
            msg({
              message: `Bots can no longer trade on your Hyperliquid account, so this deployment’s open entry orders couldn’t be cancelled. Cancel them yourself on the ${ph({ coin })} trade page. Exit orders stay on the exchange.`,
            }),
          ),
          action: {
            kind: "trade",
            label: i18n._(msg({ message: `Go to ${ph({ coin })} trade` })),
          },
        };
      case "unknown":
        return {
          tone: "warning",
          title: i18n._(msg`Order result unknown`),
          body: i18n._(msg`Checking whether an order reached Hyperliquid.`),
          detail: i18n._(
            msg`We couldn’t confirm whether an order reached Hyperliquid. This deployment stays paused until we’ve reconciled it with the exchange.`,
          ),
          action: null,
        };
      case null:
        return null;
    }
  }
  if (deployment.status === "stopped") {
    const when =
      deployment.stoppedAt === null ? "" : formatDateTime(deployment.stoppedAt, i18n.locale);
    switch (deployment.stopReason) {
      case "user":
        return {
          tone: "neutral",
          title: i18n._(msg`You stopped it`),
          body: live
            ? i18n._(msg({ message: `Stopped on ${ph({ when })}.` }))
            : i18n._(
                msg({
                  message: `Closed at the latest 15m close · ${ph({ when })}.`,
                }),
              ),
          detail: live
            ? i18n._(
                msg({
                  message: `Stopped on ${ph({ when })}. Its orders were cancelled.`,
                }),
              )
            : i18n._(
                msg({
                  message: `Closed the position at the latest close, ${ph({ when })}.`,
                }),
              ),
          action: null,
        };
      case "drawdown": {
        const cap = deployment.maxDrawdownPct ?? "—";
        return {
          tone: "short",
          title: i18n._(msg`Drawdown limit reached`),
          body: i18n._(
            msg({
              message: `Equity fell ${ph({ cap })}% from peak. Position closed.`,
            }),
          ),
          detail: live
            ? i18n._(
                msg({
                  message: `Equity fell ${ph({ cap })}% from its peak, so we closed the position and stopped. Anything left over on Hyperliquid is yours to manage.`,
                }),
              )
            : i18n._(
                msg({
                  message: `Equity fell ${ph({ cap })}% from its peak, so we closed the position and stopped.`,
                }),
              ),
          action: null,
        };
      }
      case "liquidated":
        return {
          tone: "short",
          title: i18n._(msg`Liquidated`),
          body: i18n._(msg({ message: `${ph({ coin })} position liquidated · ${ph({ when })}.` })),
          detail: i18n._(
            msg({
              message: `The ${ph({ coin })} position was liquidated on ${ph({ when })}. With isolated margin, only this position’s margin was lost.`,
            }),
          ),
          action: null,
        };
      case null:
        return null;
    }
  }
  // 运行中卡在等行情（SIG-220）：下一根迟迟没到，到了自动接着跑
  if (marketDataWait(deployment, events) !== null) {
    return {
      tone: "neutral",
      title: i18n._(msg`Waiting for market data`),
      body: i18n._(msg`The next candle hasn’t arrived yet. It picks up again once it does.`),
      detail: i18n._(
        msg`Nothing is evaluated or traded while it waits. Your position and exit orders stay in place.`,
      ),
      action: null,
    };
  }
  return null;
}

/** 暂停原因提示恢复可能还不行时，屏底的一句提醒（按钮照常可点，服务端按当下状况判）。 */
export function resumeCautionNote(i18n: I18n, gate: ResumeGate): string | null {
  if (gate.kind !== "resume" || gate.caution === null) return null;
  switch (gate.caution) {
    case "delegation_expiring":
      return i18n._(msg`Renew bot trading before resuming.`);
    case "delegation_revoked":
      return i18n._(msg`Allow bots to trade again before resuming.`);
    case "unknown":
      return i18n._(msg`You can resume once the order is reconciled.`);
    case "kill_switch":
      return i18n._(msg`Turn bot trading back on to resume.`);
  }
}

/** 生命周期写失败的一句（服务端错误码 → 文案；错误先经 `readStrategyError`（`@sigla/strategy/shell`） 判别）。 */
export function lifecycleFailure(i18n: I18n, info: StrategyErrorInfo): string {
  const { failure } = info;
  switch (info.code) {
    case "SCRIPT_FAILED":
      return failure?.location === null || failure === null
        ? i18n._(
            msg({
              message: `The script failed while warming up: ${ph({ message: failure?.message ?? "" })}`,
            }),
          )
        : i18n._(
            msg({
              message: `The script failed while warming up, line ${ph({ line: failure.location.line })}: ${ph({ message: failure.message })}`,
            }),
          );
    case "POSITION_DRIFT":
      return i18n._(msg`The position on Hyperliquid changed. Review it before resuming.`);
    case "OUTCOME_UNKNOWN":
      return i18n._(msg`An order result is still being checked. Try again once it’s reconciled.`);
    case "DELEGATION_INACTIVE":
      return i18n._(msg`Bot trading isn’t allowed on your account. Turn it back on to resume.`);
    case "DELEGATION_EXPIRING":
      return i18n._(msg`Bot trading ends within 24 hours. Renew it to resume.`);
    case "KILL_SWITCH":
      return i18n._(msg`Bot trading is stopped. Turn it back on to resume.`);
    case "NO_MARKET_DATA":
      return info.archiveStale
        ? i18n._(msg`Market data is behind. Try again in a moment.`)
        : i18n._(msg`There’s no market data for this coin yet.`);
    case "ACCOUNT_READ_BUSY":
      return hyperliquidBusy(i18n, info.retryAfterSeconds);
    case "DEPLOYMENT_STOPPED":
      return i18n._(msg`This deployment has already stopped.`);
    default:
      return i18n._(msg`Something went wrong. Please try again.`);
  }
}

/** HL 账户读额度用完（SIG-221，503 `ACCOUNT_READ_BUSY` / 开实盘检查带 `retryAfter`）：有秒数就写秒数。 */
function hyperliquidBusy(i18n: I18n, retryAfterSeconds: number | null): string {
  return retryAfterSeconds === null
    ? i18n._(msg`Hyperliquid is busy. Try again in a moment.`)
    : i18n._(
        msg({
          message: `Hyperliquid is busy. Try again in ${ph({ seconds: retryAfterSeconds })}s.`,
        }),
      );
}

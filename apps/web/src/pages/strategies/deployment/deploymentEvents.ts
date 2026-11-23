// 部署事件 → Events 页签的一行（SIGLA-1882，稿 `web-deployment` 的 Events）：圆点色、标题、一句说明。稿上有的照稿，稿上没有的同 mobile
// `deploymentEvents.ts`。成交 / 交易有自己的页签，下单写的原始回执与过期的待推进 K 线只供排查，都不在这里列。最后补一行「Started」
//（启动不是事件种类，从部署本身拼出来，D10）。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type { Deployment, DeploymentEvent } from "@sigla/strategy";
import { LIVE_SKIP_REASON, RESOLVED_STATUS, SKIP_REASON, STOP_REASON } from "@sigla/strategy/shell";

import { capLabel, leverageLabel, pauseReasonLine, rejectionReason } from "./deploymentCopy";

export type EventTone = "warning" | "destructive" | "muted";

export interface EventRow {
  readonly tone: EventTone;
  readonly title: string;
  readonly body: string | null;
}

export function eventRow(
  i18n: I18n,
  event: DeploymentEvent,
  deployment: Pick<Deployment, "mode" | "config">,
  versionLabel: (versionId: string) => string,
  /** 规则通知找规则名（`ruleNameOf`）；没名字为 null。 */
  ruleName: (ruleId: string) => string | null,
): EventRow | null {
  const { coin } = deployment.config;
  switch (event.kind) {
    case "paused":
      return {
        tone: "warning",
        title: i18n._(msg`Paused`),
        body: pauseReasonLine(i18n, event.reason, null),
      };
    case "resumed":
      return { tone: "muted", title: i18n._(msg`Resumed`), body: null };
    case "stopped":
      return {
        tone: event.reason === "user" ? "muted" : "destructive",
        title: i18n._(msg`Stopped`),
        body: i18n._(STOP_REASON[event.reason]),
      };
    case "version_switched": {
      const from = versionLabel(event.from);
      const to = versionLabel(event.to);
      return {
        tone: "muted",
        title: i18n._(msg`Version switched`),
        body:
          deployment.mode === "live"
            ? i18n._(
                msg({
                  message: `${ph({ from })} → ${ph({ to })}. Exit orders carried over until ${ph({ to })} replaced them.`,
                }),
              )
            : `${from} → ${to}.`,
      };
    }
    // 引擎更新并进 Events（2026-11-18 策略 UI 评审第 1 批，不再单开页签）：标题写升到哪版，说明列这次带来的变更（说明目前是英文）
    case "engine_upgraded":
      return {
        tone: "muted",
        title: i18n._(msg({ message: `Engine updated to ${ph({ to: event.to })}` })),
        body:
          event.changes.length === 0
            ? null
            : event.changes.map((change) => change.summary).join(" "),
      };
    case "error":
      return {
        tone: "warning",
        title: i18n._(msg`Script error`),
        body:
          event.error.location === null
            ? i18n._(
                msg({ message: `${ph({ error: event.error.message })} This bar was skipped.` }),
              )
            : i18n._(
                msg({
                  message: `${ph({ error: event.error.message })} at line ${ph({ line: event.error.location.line })}. This bar was skipped.`,
                }),
              ),
      };
    case "skipped":
      return {
        tone: "warning",
        title: i18n._(msg`Order skipped`),
        body:
          event.order.reason === "invalid_risk_stop"
            ? null
            : i18n._(SKIP_REASON[event.order.reason]),
      };
    case "partial_fill":
      return {
        tone: "warning",
        title: i18n._(msg`Partial fill`),
        body: i18n._(
          msg({
            message: `IOC filled ${ph({ filled: withThousands(event.filledSize) })} of ${ph({ requested: withThousands(event.requestedSize) })} ${ph({ coin })}. The rest was canceled.`,
          }),
        ),
      };
    case "rejected_signal":
      return {
        tone: "warning",
        title: i18n._(msg`Signal skipped`),
        body: i18n._(
          msg({
            message: `Order rejected: ${ph({ reason: rejectionReason(i18n, event.reasons) })}.`,
          }),
        ),
      };
    case "live_skipped":
      return {
        tone: "warning",
        title: i18n._(msg`Signal skipped`),
        body: i18n._(LIVE_SKIP_REASON[event.reason] ?? msg`The order wasn’t sent.`),
      };
    // 开仓因 Bot 每分钟额度排队（SIGLA-2342）：到点接着下单
    case "live_deferred":
      return {
        tone: "muted",
        title: i18n._(msg`Entry queued`),
        body: i18n._(msg`Too many bot actions this minute. It goes out once the limit frees up.`),
      };
    case "fee_reconciled":
      return {
        tone: "muted",
        title: i18n._(msg`Fee settled`),
        body: i18n._(
          msg({
            message: `Hyperliquid fee ${ph({ hl: formatOfficialQuote(event.hlFee) })}, builder fee ${ph({ builder: formatOfficialQuote(event.builderFee) })} USDC.`,
          }),
        ),
      };
    case "live_unknown":
      return {
        tone: "warning",
        title: i18n._(msg`Order result unknown`),
        body: i18n._(msg`Checking whether it reached Hyperliquid.`),
      };
    case "unknown_resolved":
      return {
        tone: "muted",
        title: i18n._(msg`Order result confirmed`),
        body: i18n._(RESOLVED_STATUS[event.status] ?? msg`Reconciled with Hyperliquid.`),
      };
    case "position_drift":
      return {
        tone: "warning",
        title: i18n._(msg`Position changed outside the strategy`),
        body: i18n._(
          msg({
            message: `Recorded ${ph({ expected: withThousands(event.expected) })} · on exchange ${ph({ actual: withThousands(event.actual) })}`,
          }),
        ),
      };
    case "drift_settled":
      return {
        tone: "muted",
        title: i18n._(msg`Continued with the exchange position`),
        body: `${withThousands(event.from)} → ${withThousands(event.to)}`,
      };
    case "rule_notification": {
      // 规则的 Notify 动作触发（2026-11-23 策略稿裁决 #11）：中性色，标题带规则名
      const name = ruleName(event.ruleId);
      return {
        tone: "muted",
        title:
          name === null
            ? i18n._(msg`Rule alert`)
            : i18n._(msg({ message: `Rule alert · ${ph({ name })}` })),
        body: null,
      };
    }
    case "fill":
    case "trade":
    case "live_write":
    case "stale_pending_bar":
    case "bars_missing":
      return null;
  }
}

/** 列表最后的「Started」：模式 · 币 · 周期 · 杠杆 · 初始资金 · 回撤上限。 */
export function startedRow(i18n: I18n, deployment: Deployment): EventRow {
  const { config, maxDrawdownPct } = deployment;
  const parts = [
    deployment.mode === "live" ? i18n._(msg`Live`) : i18n._(msg`Paper`),
    config.coin,
    config.interval,
    leverageLabel(i18n, config.leverage),
    `${formatOfficialQuote(config.initialCapital)} USDC`,
    maxDrawdownPct === null
      ? i18n._(msg`No drawdown limit`)
      : i18n._(msg({ message: `Drawdown limit ${ph({ cap: capLabel(maxDrawdownPct) })}%` })),
  ];
  return { tone: "muted", title: i18n._(msg`Started`), body: parts.join(" · ") };
}

// 部署事件 → Events 段的一行（SIGLA-1884，稿 `mobile-deployment` 的 Events）：图标、颜色、标题、一句说明。成交 / 交易有自己的段，
// 下单写的原始回执与过期的待推进 K 线只供排查，都不在这里列。引擎更新也是这里的一行（2026-11-18 策略 UI 评审第 1 批，原 Engine 段）。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type { DeploymentEvent } from "@sigla/strategy";
import {
  isRiskLimitRejection,
  LIVE_SKIP_REASON,
  PAUSE_REASON,
  RESOLVED_STATUS,
  SKIP_REASON,
  STOP_REASON,
} from "@sigla/strategy/shell";

import type { ThemePalette } from "../../../platform/theme/palette";
import type { IconName } from "../../../ui";

export interface EventRow {
  readonly icon: IconName;
  readonly color: keyof ThemePalette;
  readonly title: string;
  readonly text: string | null;
}

export function eventRow(
  i18n: I18n,
  event: DeploymentEvent,
  versionLabel: (versionId: string) => string,
  /** 规则通知找规则名（`ruleNameOf`）；没名字为 null。 */
  ruleName: (ruleId: string) => string | null,
): EventRow | null {
  switch (event.kind) {
    case "paused":
      return {
        icon: "time-outline",
        color: "warning",
        title: i18n._(msg`Paused`),
        text: i18n._(PAUSE_REASON[event.reason]),
      };
    case "resumed":
      return {
        icon: "refresh",
        color: "mutedForeground",
        title: i18n._(msg`Resumed`),
        text: null,
      };
    case "stopped":
      return {
        icon: "stop",
        color: "mutedForeground",
        title: i18n._(msg`Stopped`),
        text: i18n._(STOP_REASON[event.reason]),
      };
    case "version_switched":
      return {
        icon: "swap-horizontal",
        color: "mutedForeground",
        title: i18n._(msg`Switched version`),
        text: `${versionLabel(event.from)} → ${versionLabel(event.to)}`,
      };
    case "error":
      return {
        icon: "warning-outline",
        color: "short",
        title: i18n._(msg`Script error`),
        text:
          event.error.location === null
            ? event.error.message
            : i18n._(
                msg({
                  message: `Line ${ph({ line: event.error.location.line })}: ${ph({ message: event.error.message })} · candle skipped`,
                }),
              ),
      };
    case "skipped":
      return {
        icon: "alert-circle-outline",
        color: "warning",
        title: i18n._(msg`Order skipped`),
        text:
          event.order.reason === "invalid_risk_stop"
            ? null
            : i18n._(SKIP_REASON[event.order.reason]),
      };
    case "partial_fill":
      return {
        icon: "alert-circle-outline",
        color: "warning",
        title: i18n._(msg`Partial fill`),
        text: i18n._(
          msg({
            message: `Filled ${ph({ filled: withThousands(event.filledSize) })} of ${ph({ requested: withThousands(event.requestedSize) })} · rest cancelled`,
          }),
        ),
      };
    case "rejected_signal":
      // 交易所拒单带的是 HL 的原话；风控闸拒带的是限额代码（下划线串），不原样上屏
      return {
        icon: "alert-circle-outline",
        color: "warning",
        title: i18n._(msg`Order rejected`),
        text: isRiskLimitRejection(event.reasons)
          ? i18n._(msg`Blocked by your trading limits.`)
          : event.reasons.join(" · "),
      };
    case "live_skipped":
      return {
        icon: "alert-circle-outline",
        color: "warning",
        title: i18n._(msg`Signal skipped`),
        text: i18n._(LIVE_SKIP_REASON[event.reason] ?? msg`The order wasn’t sent.`),
      };
    case "live_unknown":
      return {
        icon: "alert-circle-outline",
        color: "warning",
        title: i18n._(msg`Order result unknown`),
        text: i18n._(msg`Checking whether it reached Hyperliquid.`),
      };
    // 开仓因 Bot 每分钟额度排队（SIGLA-2342）：到点接着下单
    case "live_deferred":
      return {
        icon: "time-outline",
        color: "mutedForeground",
        title: i18n._(msg`Entry queued`),
        text: i18n._(msg`Too many bot actions this minute. It goes out once the limit frees up.`),
      };
    case "unknown_resolved":
      return {
        icon: "checkmark-circle",
        color: "mutedForeground",
        title: i18n._(msg`Order result confirmed`),
        text: i18n._(RESOLVED_STATUS[event.status] ?? msg`Reconciled with Hyperliquid.`),
      };
    case "fee_reconciled":
      return {
        icon: "checkmark-circle",
        color: "mutedForeground",
        title: i18n._(msg`Fees settled`),
        text: i18n._(
          msg({
            message: `HL ${ph({ hl: formatOfficialQuote(event.hlFee) })} · Builder ${ph({ builder: formatOfficialQuote(event.builderFee) })}`,
          }),
        ),
      };
    case "position_drift":
      return {
        icon: "warning-outline",
        color: "warning",
        title: i18n._(msg`Position changed outside the strategy`),
        text: i18n._(
          msg({
            message: `Recorded ${ph({ expected: event.expected })} · on exchange ${ph({ actual: event.actual })}`,
          }),
        ),
      };
    case "drift_settled":
      return {
        icon: "checkmark-circle",
        color: "mutedForeground",
        title: i18n._(msg`Continued with the exchange position`),
        text: `${withThousands(event.from)} → ${withThousands(event.to)}`,
      };
    case "engine_upgraded":
      return {
        icon: "hardware-chip-outline",
        color: "mutedForeground",
        title: i18n._(msg`Engine updated`),
        text: [
          `${event.from} → ${event.to}`,
          ...event.changes.map((change) => change.summary),
        ].join("\n"),
      };
    case "rule_notification": {
      // 规则的 Notify 动作触发（2026-11-23 策略稿裁决 #11）：中性色，标题带规则名
      const name = ruleName(event.ruleId);
      return {
        icon: "notifications-outline",
        color: "mutedForeground",
        title:
          name === null
            ? i18n._(msg`Rule alert`)
            : i18n._(msg({ message: `Rule alert · ${ph({ name })}` })),
        text: null,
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

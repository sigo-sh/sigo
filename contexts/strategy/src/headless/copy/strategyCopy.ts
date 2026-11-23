// 策略面两壳共用的文案表与分类（ADR-0331 §1–§2，SIG-160；原 web `platform/strategy/strategyCopy.ts` + mobile `screens/strategies/strategyCopy.ts`
// 与两壳 `deploymentEvents.ts` 里逐字相同的几张表）。`msg` 只在编译期展开，catalog 仍归 `@sigla/i18n-catalog`（ADR-0332）；
// 壳拿描述符调 `i18n._()`。带平台措辞的（「在手机上恢复」之类）留壳，不进本文件。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { DeploymentEvent, PauseReason, Provenance, StopReason } from "../../index";

/** 暂停原因的一句话（部署行「Paused · <原因>」）。 */
export const PAUSE_REASON: Readonly<Record<PauseReason, MessageDescriptor>> = {
  user: msg`You paused it`,
  errors: msg`Script errors`,
  dormant: msg`App not opened for 30 days`,
  drift: msg`Position mismatch`,
  rejections: msg`Orders rejected`,
  unknown: msg`Order outcome unknown`,
  delegation_expiring: msg`Bot trading ends soon`,
  delegation_revoked: msg`Bot trading ended`,
  kill_switch: msg`Bot trading stopped`,
};

/** 停止原因的一句话（部署行「Stopped · <原因>」）。 */
export const STOP_REASON: Readonly<Record<StopReason, MessageDescriptor>> = {
  user: msg`You stopped it`,
  drawdown: msg`Drawdown limit reached`,
  liquidated: msg`Liquidated`,
};

/** 回测失败的一句人话：普通用户不读错误码，码与源码位置留在回测报告里。 */
export function backtestFailureLabel(code: string): MessageDescriptor {
  switch (code) {
    case "no_data":
      return msg`No market data`;
    case "leverage_exceeds_market":
      return msg`Leverage too high`;
    case "cpu_limit_exceeded":
      return msg`Took too long`;
    case "memory_limit_exceeded":
      return msg`Used too much memory`;
    // SIG-200：跨币 / 多周期观察点的回测超过判断 K 线或读取数据上限（不占配额，缩短区间或减少引用可重跑）
    case "observation_data_limit":
      return msg`Too much data`;
    default:
      return msg`Script error`;
  }
}

/** 版本「谁存的」：Bot 出处写 Bot 名（Bot 已删按「a bot」），所有者自己改的写 Edited by you，出处不明只写 Saved。 */
export function savedByLabel(
  provenance: Provenance | null,
  botName: (botId: string) => string | null,
): MessageDescriptor | { readonly bot: string } {
  if (provenance === null) return msg`Saved`;
  if (provenance.kind === "user") return msg`Edited by you`;
  const name = botName(provenance.botId);
  return name === null ? msg`Saved by a bot` : { bot: name };
}

/** 同 {@link savedByLabel}，但直接给整句字符串（Bot 名插进句子；不需要把 Bot 名单独渲染的壳用）。 */
export function savedByText(
  i18n: I18n,
  provenance: Provenance | null,
  botName: (botId: string) => string | null,
): string {
  const label = savedByLabel(provenance, botName);
  return "bot" in label
    ? i18n._(msg({ message: `Saved by ${ph({ name: label.bot })}` }))
    : i18n._(label);
}

/** 模拟引擎跳过的单子。 */
export const SKIP_REASON = {
  size_below_lot: msg`Order size is below the minimum lot.`,
  no_equity: msg`No equity left to open with.`,
  insufficient_margin: msg`Not enough margin for the order.`,
} as const;

/** 实盘没发出去的原因（`live_skipped.reason`）。 */
export const LIVE_SKIP_REASON: Readonly<Record<string, MessageDescriptor>> = {
  notional_below_minimum: msg`The order was below Hyperliquid’s minimum value.`,
  size_below_lot: msg`The order was below the minimum size.`,
  no_equity: msg`No equity left to open with.`,
  price_below_tick: msg`The price was finer than the market allows.`,
  superseded_trailing: msg`A newer trailing stop replaced it.`,
  entry_aborted: msg`The entry was called off before it was sent.`,
};

/** 查清后的单子状态（照抄 HL `orderStatus`；`missing` / `unconfirmed` 是本仓补的两种）。 */
export const RESOLVED_STATUS: Readonly<Record<string, MessageDescriptor>> = {
  filled: msg`It filled on Hyperliquid.`,
  open: msg`It’s resting on Hyperliquid.`,
  canceled: msg`It was canceled.`,
  missing: msg`It never reached Hyperliquid.`,
  unconfirmed: msg`Checked against your position on Hyperliquid.`,
};

/** 风控闸拒单的限额代码形如 `daily_notional_limit`（不原样上屏）。 */
const RISK_CODE = /^[a-z]+(?:_[a-z]+)*$/;

/** 被拒原因是否全是风控限额代码（= 被自己的交易限额挡下）；交易所拒单带 HL 原话，不是。空列表不算。 */
export function isRiskLimitRejection(reasons: readonly string[]): boolean {
  return reasons.length > 0 && reasons.every((reason) => RISK_CODE.test(reason));
}

type EventOf<K extends DeploymentEvent["kind"]> = Extract<DeploymentEvent, { kind: K }>;

/** 某种事件里最近的一条（事件新的在前）。 */
export function latestEvent<K extends DeploymentEvent["kind"]>(
  events: readonly DeploymentEvent[],
  kind: K,
): EventOf<K> | null {
  return events.find((event): event is EventOf<K> => event.kind === kind) ?? null;
}

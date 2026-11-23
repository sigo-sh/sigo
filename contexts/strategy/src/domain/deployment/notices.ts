import type { StrategyNoticeKind, StrategyPushIntent } from "@sigla/notifications/contract";

import type { Deployment, DeploymentEvent, PauseReason } from "../entities/deployment";

// 模拟部署的推送（spec §5「通知」，SIGLA-1879）：开仓、平仓、出错，以及自动暂停 / 自动停止。走现有推送通道：所有者 DO 把
// 意图投进 Queue，apps/server 按设备订阅（种类 `strategy`）去重、按设备 locale 渲染模板发 Expo。
// 🔒 隐私（同 bot 推送契约）：意图里只有模板键 + 币种 + 脚本名（用户自己起的）+ 不透明 ID；金额、价格、方向、脚本内容不进。

/** 部署通知种类：形状与锁屏文案归 `@sigla/notifications/contract`（ADR-0330 §1，SIG-126），哪些事件推哪种由这里判。 */
export type DeploymentNoticeKind = StrategyNoticeKind;

/**
 * 静音只压这几种；自动暂停 / 停止要用户处理，照常推。模拟的脚本出错也能静音（spec §5）；实盘压开仓、平仓、部分成交
 *（spec §11.8，SIGLA-2047）与开仓因 Bot 额度顺延（SIGLA-2342）。
 */
const SILENCEABLE_KINDS: Record<Deployment["mode"], ReadonlySet<DeploymentNoticeKind>> = {
  paper: new Set<DeploymentNoticeKind>([
    "opened",
    "closed",
    "added",
    "reduced",
    "error",
    "rule_notification",
  ]),
  live: new Set<DeploymentNoticeKind>([
    "live_opened",
    "live_closed",
    "live_added",
    "live_reduced",
    "partial_fill",
    "live_deferred",
    "rule_notification",
  ]),
};

export interface DeploymentNotice {
  readonly kind: DeploymentNoticeKind;
  readonly deploymentId: string;
  readonly coin: string;
  readonly scriptName: string;
  /** 事件发生的时刻（同一部署同种通知的去重键之一）。 */
  readonly time: number;
}

/** 自动暂停才推（用户自己点的不推）；仓位偏差、连续被拒、结果不明、委托暂停、kill switch 是实盘的（SIGLA-2048 / 2049 / 2050 / 2051）。 */
const PAUSED_NOTICE: Record<PauseReason, DeploymentNoticeKind | null> = {
  user: null,
  errors: "paused_errors",
  dormant: "paused_dormant",
  drift: "paused_drift",
  rejections: "paused_rejections",
  unknown: "paused_unknown",
  delegation_expiring: "paused_delegation_expiring",
  delegation_revoked: "paused_delegation_revoked",
  kill_switch: "paused_kill_switch",
};

function noticeKind(event: DeploymentEvent): DeploymentNoticeKind | null {
  switch (event.kind) {
    case "partial_fill":
    case "rejected_signal":
    case "live_deferred":
    case "rule_notification":
      return event.kind;
    case "live_write":
    case "live_skipped":
    case "live_unknown":
    case "unknown_resolved":
    case "stale_pending_bar":
    case "bars_missing":
    case "position_drift":
    case "drift_settled":
    case "fee_reconciled":
      // 仓位偏差（position_drift）的暂停与推送归 SIGLA-2048；手续费修正（fee_reconciled）不推送
      return null;
    case "fill":
      // 补记的手动成交不推（是所有者自己下的单，SIGLA-2048）；加仓推加仓（SIG-205）
      if (event.fill.action !== "open" || event.fill.trigger === "manual") return null;
      return event.fill.positionChange === "add" ? "added" : "opened";
    case "trade":
      // 用户自己停掉时平的那笔不推（是他刚点的）；补记的手动平仓同理。只平了一部分的推减仓（SIG-205）。
      if (event.trade.exitOrderId === "deployment_stop" || event.trade.exitTrigger === "manual")
        return null;
      return event.trade.partial === true ? "reduced" : "closed";
    case "error":
      return "error";
    case "paused":
      return PAUSED_NOTICE[event.reason];
    case "stopped":
      if (event.reason === "liquidated") return "stopped_liquidated";
      return event.reason === "drawdown" ? "stopped_drawdown" : null;
    case "skipped":
    case "resumed":
    case "version_switched":
    case "engine_upgraded":
      return null;
  }
}

/** 加仓 / 减仓的通知（模拟、实盘）。 */
const SCALING_KINDS: ReadonlySet<DeploymentNoticeKind> = new Set<DeploymentNoticeKind>([
  "added",
  "reduced",
  "live_added",
  "live_reduced",
]);

/** 模拟的文案写死了「模拟仓位」，实盘换成实盘专用的那种。 */
const LIVE_KIND: Partial<Record<DeploymentNoticeKind, DeploymentNoticeKind>> = {
  opened: "live_opened",
  closed: "live_closed",
  added: "live_added",
  reduced: "live_reduced",
  stopped_liquidated: "live_liquidated",
};

/** 这批事件要推的通知（静音的部署只推自动暂停 / 停止）。 */
export function deploymentNotices(
  deployment: Deployment,
  scriptName: string,
  events: readonly DeploymentEvent[],
): DeploymentNotice[] {
  const notifiedBars = new Set<number>();
  // 加仓 / 减仓每根只推一条（SIG-205）：条件持续成立的加仓不会一根推好几条
  const scaledBars = new Set<string>();
  return events.flatMap((event) => {
    const paperKind = noticeKind(event);
    const kind =
      deployment.mode === "live" && paperKind !== null
        ? (LIVE_KIND[paperKind] ?? paperKind)
        : paperKind;
    if (kind === null || (deployment.muted && SILENCEABLE_KINDS[deployment.mode].has(kind)))
      return [];
    // 同一部署每根只推一条，私有规则 ID 只留在部署事件。
    if (kind === "rule_notification") {
      if (notifiedBars.has(event.time)) return [];
      notifiedBars.add(event.time);
    }
    if (SCALING_KINDS.has(kind)) {
      const key = `${kind}:${event.time}`;
      if (scaledBars.has(key)) return [];
      scaledBars.add(key);
    }
    return [
      {
        kind,
        deploymentId: deployment.id,
        coin: deployment.config.coin,
        scriptName,
        time: event.time,
      },
    ];
  });
}

// —— 组推送意图：形状归 `@sigla/notifications/contract`，契约前后兼容：改形状先发 server 再发 strategy。——

/** 推送意图多久没发出去就作废（过期即丢弃）。 */
export const DEPLOYMENT_PUSH_TTL_MS = 60 * 60_000;

export function strategyPushIntent(
  userId: string,
  notice: DeploymentNotice,
  now: number,
): StrategyPushIntent {
  return {
    v: 1,
    kind: "strategy",
    intentId: `strategy:${notice.deploymentId}:${notice.kind}:${notice.time}`,
    userId,
    deploymentId: notice.deploymentId,
    scriptName: notice.scriptName,
    coin: notice.coin,
    notice: notice.kind,
    expiresAt: new Date(now + DEPLOYMENT_PUSH_TTL_MS).toISOString(),
  };
}

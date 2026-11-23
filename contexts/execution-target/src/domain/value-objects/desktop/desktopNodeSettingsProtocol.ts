import type { DesktopNodeActivityView } from "./desktopAudit";
import type {
  DesktopBackgroundKilledReason,
  DesktopBackgroundState,
} from "./desktopBackgroundCommand";

// Bot 设置「执行端」区里每台电脑的视图（规格 `docs/bot/desktop-node.md` §10.1，ADR-0262 §3）：`GET /desktop-nodes`。
// 只读镜像 + 在线判定；远程只能收紧（关开关 `POST /desktop-nodes/:id/disable`、移除 `DELETE /desktop-nodes/:id`），没有放宽入口。
//
// 零运行时依赖：本文件经 `.` 门进两壳、经 `/server` 门进 apps/bot。

export interface DesktopNodeView {
  readonly nodeId: string;
  readonly name: string;
  readonly online: boolean;
  /** 最后在线时刻（ISO）；在线时 = 现在；从没连上过 = null。 */
  readonly lastSeenAt: string | null;
  /** 「允许 Bot 使用这台电脑」：本机开关开着且没被远程关。 */
  readonly enabled: boolean;
  /** 远程关还没送达这台电脑（它离线，下次连上时先执行）。 */
  readonly disabledRemotely: boolean;
  /** 「信任这台电脑」镜像：true = 不再确认，false = 每个动作要确认。 */
  readonly trusted: boolean;
  /** 钉在这台电脑上的审批手机（镜像减去已要求删除的）；只有手机 App 能当审批手机（规格 §4.4）。 */
  readonly approvers: readonly DesktopApproverView[];
  /**
   * 这台电脑上在跑与 24 h 内结束的后台命令（DO 镜像，SIGLA-2256，ADR-0277 §8）：三端都能停；线程里的后台命令卡也按
   * `commandId` 从这里取实时状态。不带输出。
   */
  readonly commands: readonly DesktopBackgroundCommandView[];
  /**
   * 这台电脑的最近活动（所有者级审计的后 6 个 stage，SIGLA-2260）：接入 / 移除 / 远程关开关 / 信任变化 / 审批手机变化 /
   * 安全事故。新在前；不含内容。
   */
  readonly activity: readonly DesktopNodeActivityView[];
}

export interface DesktopBackgroundCommandView {
  readonly commandId: string;
  /** 启动它的 bot。 */
  readonly botId: string;
  /** 命令摘要（≤ 200 字符）。 */
  readonly summary: string;
  readonly startedAt: string;
  readonly state: DesktopBackgroundState;
  readonly exitCode: number | null;
  readonly killedReason: DesktopBackgroundKilledReason | null;
  readonly endedAt: string | null;
}

export interface DesktopApproverView {
  readonly approverId: string;
  readonly deviceName: string;
}

/**
 * 扫码钉住在手机结果页上的状态（`GET /desktop-nodes/:id/approver-pairings/:pairingId`）：`pending` 等电脑上点「添加」；
 * 其余为终态（同 `DesktopApproverPairingOutcome`）。
 */
export const DESKTOP_APPROVER_PAIRING_STATUSES = [
  "pending",
  "added",
  "denied",
  "invalid",
  "expired",
  "unavailable",
] as const;
export type DesktopApproverPairingState = (typeof DESKTOP_APPROVER_PAIRING_STATUSES)[number];

export interface DesktopNodesView {
  readonly nodes: readonly DesktopNodeView[];
}

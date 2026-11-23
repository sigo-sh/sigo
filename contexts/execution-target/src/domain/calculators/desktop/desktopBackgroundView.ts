import type { DesktopBackgroundKilledReason } from "../../value-objects/desktop/desktopBackgroundCommand";
import type { DesktopBackgroundCommandView } from "../../value-objects/desktop/desktopNodeSettingsProtocol";

// 后台命令卡 / 电脑详情列表的读模型（SIGLA-2256，规格 §10.1 / §10.6，ADR-0277 §8）：DO 镜像的一条 → 三态（运行中 / 已结束 /
// 已停止）+ 时长 + 退出码 + 回收原因。壳只格式化。

export type DesktopBackgroundPhase =
  /** 在跑：卡上给「停止」。 */
  | "running"
  /** 自己退出了（含非零退出码）。 */
  | "exited"
  /** 被回收（停止 / 6 h 到点 / 退出 / 关开关 / 移除 / 运维）。 */
  | "stopped"
  /** 镜像里已没有（过了 24 h、或电脑已移除）：只知道启动过，状态不明。 */
  | "unknown";

export interface DesktopBackgroundDisplay {
  readonly phase: DesktopBackgroundPhase;
  readonly exitCode: number | null;
  readonly killedReason: DesktopBackgroundKilledReason | null;
  /** 已结束的运行时长（毫秒）；在跑 / 状态不明为 null。 */
  readonly durationMs: number | null;
  readonly startedAt: string;
  /** 自己退出、退出码非 0（壳标成警示色）。 */
  readonly failed: boolean;
}

/** 一条后台命令的显示态：`view` 为 null = 镜像里没有。 */
export function desktopBackgroundDisplay(
  startedAt: string,
  view: DesktopBackgroundCommandView | null,
): DesktopBackgroundDisplay {
  if (view === null)
    return {
      phase: "unknown",
      exitCode: null,
      killedReason: null,
      durationMs: null,
      startedAt,
      failed: false,
    };
  const durationMs =
    view.endedAt === null
      ? null
      : Math.max(0, Date.parse(view.endedAt) - Date.parse(view.startedAt)) || 0;
  return {
    phase: view.state === "running" ? "running" : view.state === "exited" ? "exited" : "stopped",
    exitCode: view.exitCode,
    killedReason: view.killedReason,
    durationMs,
    startedAt: view.startedAt,
    failed: view.state === "exited" && view.exitCode !== null && view.exitCode !== 0,
  };
}

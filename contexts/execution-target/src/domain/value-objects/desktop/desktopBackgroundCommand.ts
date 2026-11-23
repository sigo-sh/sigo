// 后台命令的状态与回收原因（规格 `docs/bot/desktop-node.md` §5.4.1，ADR-0277 §4，SIGLA-2256）：节点线协议、DO 镜像、
// 工具结果与三端卡共用这一份封闭清单。零运行时依赖。

/** 后台命令的状态：在跑 / 自己退出 / 被回收。 */
export const DESKTOP_BACKGROUND_STATES = ["running", "exited", "killed"] as const;
export type DesktopBackgroundState = (typeof DESKTOP_BACKGROUND_STATES)[number];

/**
 * 被回收的原因（ADR-0277 §4，分别记）：
 * - `stopped`：用户 / bot 停止（工具、托盘、三端电脑详情）；
 * - `max_duration`：跑满 6 h；
 * - `app_quit`：Sigla 退出或执行器崩溃；
 * - `disabled`：关了「允许 Bot 使用这台电脑」（本机或远程）；
 * - `removed`：电脑被移除或父会话结束；
 * - `desktop_unavailable`：运维急停 `desktop.enabled = false`；
 * - `capability_disabled`：运维停用 `shell`（`disabledCapabilities`）或金丝雀停用。
 */
export const DESKTOP_BACKGROUND_KILLED_REASONS = [
  "stopped",
  "max_duration",
  "app_quit",
  "disabled",
  "removed",
  "desktop_unavailable",
  "capability_disabled",
] as const;
export type DesktopBackgroundKilledReason = (typeof DESKTOP_BACKGROUND_KILLED_REASONS)[number];

// 本机连接的文案与颜色（SIGLA-2264，稿 `web-bot-execution` 的 `connection` 调节项）：桌面壳里「这台电脑」的副行与详情头部共用。
// 取值来自 `DesktopNodeShellStatus.connection`；在线用 success，连接中 / 离线重试用 text-3，其余异常用 warning。
import { useLingui } from "@lingui/react/macro";

import type { DesktopNodeShellStatus } from "@/platform/shell-adapter/shellAdapter";

export type LocalConnectionTone = "success" | "muted" | "warning";

/** 连接状态 → 干燥的 Tone（不含 i18n）。 */
export function connectionTone(
  connection: DesktopNodeShellStatus["connection"],
): LocalConnectionTone {
  if (connection === "online") return "success";
  if (connection === "connecting" || connection === "offline") return "muted";
  if (connection === "idle" || connection === "removed") return "muted";
  return "warning";
}

/** 连接状态 → 文案（web / 桌面共用同一组 msgid）。 */
export function useConnectionLabel(): (connection: DesktopNodeShellStatus["connection"]) => string {
  const { t } = useLingui();
  return (connection) => {
    switch (connection) {
      case "online":
        return t`Online`;
      case "connecting":
        return t`Connecting…`;
      case "offline":
        return t`Offline, retrying`;
      case "disabled_remotely":
        return t`Turned off from another device`;
      case "replaced":
        return t`Connected from another window`;
      case "outdated":
        return t`Update Sigla to keep using this computer`;
      case "removed":
        return t`Removed`;
      case "idle":
        return t({ message: "Off", context: "toggle-state" });
    }
  };
}

/** 连接状态是不是「这台电脑被别处关掉」——此时列表徽标按 Off 显示，本机仍可再打开。 */
export function turnedOffElsewhere(connection: DesktopNodeShellStatus["connection"]): boolean {
  return connection === "disabled_remotely";
}

/** 状态行的圆点类（Tailwind 语义色）。 */
export function connectionDotClass(tone: LocalConnectionTone): string {
  switch (tone) {
    case "success":
      return "bg-success";
    case "warning":
      return "bg-warning";
    case "muted":
      return "bg-text-3";
  }
}

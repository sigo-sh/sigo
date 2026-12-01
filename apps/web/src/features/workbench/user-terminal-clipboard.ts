import { z } from "zod";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";

const clipboardText = z.string();

export function userTerminalClipboard(desktop: DesktopWorkbench | undefined) {
  if (desktop) {
    const native = desktop.clipboard;
    if (!native) return;
    return {
      readText: async () => clipboardText.parse(await native.readText()),
      writeText: (text: string) => native.writeText(text),
    };
  }
  return navigator.clipboard;
}

export function clipboardFailure(
  action: "copy" | "paste",
  desktop: boolean,
  reason: "unavailable" | "failed",
): string {
  const label = action === "copy" ? "复制" : "粘贴";
  const access = action === "copy" ? "写入" : "读取";
  const failure =
    reason === "unavailable"
      ? `当前宿主无法${access}系统剪贴板。`
      : `系统剪贴板${access}失败，请检查权限。`;
  const fallback = desktop ? "试试系统编辑菜单" : "试试终端右键菜单";
  return `未能${label}。${failure}${fallback}中的「${label}」。`;
}

import type { TerminalReference } from "@sigo/terminals/contract";
import { useEffect } from "react";

import { useWorkbench } from "../workbench/workbench-context.ts";
import type { DesktopWorkbench } from "./desktop-workbench.ts";
import { useDesktopBridge } from "./use-desktop-bridge.ts";

// 接力（桌面）：工作台把最后聚焦的终端报给主进程，主进程盖上聚焦起点转给本机 Companion。
// 单个终端页打开即算聚焦；布局里的窗格在获得焦点或被点按时算聚焦。终端视图卸载时，若它仍是最后聚焦的，
// 报告「没有聚焦」。窗口失焦不改变最后聚焦的终端。Web 与命令行宿主不报告；主区看的是另一台电脑时
// 也不报告（接力只说这台电脑上的终端）。

let reported: string | undefined;

function keyOf({ coreId, address }: TerminalReference) {
  return JSON.stringify([coreId, address]);
}

function send(desktop: DesktopWorkbench, terminal: { coreId: string; address: string } | null) {
  // 报告失败（主进程正在退出等）不影响查看终端；下一次聚焦再报。
  desktop.reportFocus(terminal).catch((error: unknown) => console.error(error));
}

function focus(desktop: DesktopWorkbench, reference: TerminalReference) {
  const key = keyOf(reference);
  if (key === reported) return;
  reported = key;
  send(desktop, { coreId: reference.coreId, address: reference.address });
}

function release(desktop: DesktopWorkbench, reference: TerminalReference) {
  if (keyOf(reference) !== reported) return;
  reported = undefined;
  send(desktop, null);
}

/**
 * 在终端视图上报告桌面焦点；`standalone` 为单个终端页（打开即聚焦）。返回挂到视图根元素上的事件处理器；
 * 不在桌面时为空。
 */
export function useDesktopFocus(reference: TerminalReference, standalone: boolean) {
  // 只有桌面主区是本机时才报告焦点。
  const desktop = useDesktopBridge();
  const bridge = useWorkbench().local ? desktop : undefined;
  const { environmentId, coreId, address } = reference;
  useEffect(() => {
    if (!bridge) return;
    const current = { environmentId, coreId, address };
    if (standalone) focus(bridge, current);
    return () => release(bridge, current);
  }, [bridge, environmentId, coreId, address, standalone]);
  if (!bridge) return {};
  return {
    onFocusCapture: () => focus(bridge, reference),
    onPointerDownCapture: () => focus(bridge, reference),
  };
}

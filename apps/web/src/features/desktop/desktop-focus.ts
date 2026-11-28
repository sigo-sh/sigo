import { companionHostStateSchema } from "@sigo/environment/contract";
import type { HandoffFocus, TerminalReference } from "@sigo/terminals/contract";
import { useEffect } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import type { DesktopWorkbench } from "./desktop-workbench.ts";
import { useDesktopBridge } from "./use-desktop-bridge.ts";

// 接力（桌面）：工作台作为本机 Companion 的普通客户端，把最后聚焦的终端经 `POST /api/handoff/focus` 报上去
// （ADR-0014），连同聚焦起点。单个终端页打开即算聚焦；布局里的窗格在获得焦点或被点按时算聚焦。终端视图卸载时，
// 若它仍是最后聚焦的，报告「没有聚焦」。窗口失焦不改变最后聚焦的终端。Companion 重启后按原起点补报。
// 只有桌面报告（离开状态也只有桌面知道）；主区看的是另一台电脑时也不报告（接力只说这台电脑上的终端）。

let reported: { key: string; focus: HandoffFocus } | undefined;

function keyOf({ coreId, address }: TerminalReference) {
  return JSON.stringify([coreId, address]);
}

function send(client: EnvironmentClient, focus: HandoffFocus) {
  // 报告失败（Companion 正在重启等）不影响查看终端；重启就绪后补报，或下一次聚焦再报。
  client.api
    .post("/api/handoff/focus", { json: focus })
    .catch((error: unknown) => console.error(error));
}

function focus(client: EnvironmentClient, reference: TerminalReference) {
  const key = keyOf(reference);
  if (key === reported?.key) return;
  const terminal = { coreId: reference.coreId, address: reference.address };
  reported = { key, focus: { terminal, since: Date.now() } };
  send(client, reported.focus);
}

function release(client: EnvironmentClient, reference: TerminalReference) {
  if (keyOf(reference) !== reported?.key) return;
  reported = undefined;
  send(client, { terminal: null, since: Date.now() });
}

/** Companion 重启就绪后，最后聚焦的那个视图按原起点补报（Companion 不记得重启前的焦点）。 */
function resendAfterRestart(
  desktop: DesktopWorkbench,
  client: EnvironmentClient,
  reference: TerminalReference,
) {
  return desktop.onCompanionChange(() => {
    void desktop.companion.state().then((state) => {
      const parsed = companionHostStateSchema.safeParse(state);
      const current = reported;
      if (parsed.success && parsed.data.state === "running" && current?.key === keyOf(reference))
        send(client, current.focus);
    });
  });
}

/**
 * 在终端视图上报告桌面焦点；`standalone` 为单个终端页（打开即聚焦）。返回挂到视图根元素上的事件处理器；
 * 不在桌面时为空。
 */
export function useDesktopFocus(reference: TerminalReference, standalone: boolean) {
  // 只有桌面主区是本机时才报告焦点；报给主区那台电脑（本机）的 Companion。
  const desktop = useDesktopBridge();
  const { local, client } = useWorkbench();
  const bridge = local ? desktop : undefined;
  const { environmentId, coreId, address } = reference;
  useEffect(() => {
    if (!bridge) return;
    const current = { environmentId, coreId, address };
    if (standalone) focus(client, current);
    const stopResending = resendAfterRestart(bridge, client, current);
    return () => {
      stopResending();
      release(client, current);
    };
  }, [bridge, client, environmentId, coreId, address, standalone]);
  if (!bridge) return {};
  return {
    onFocusCapture: () => focus(client, reference),
    onPointerDownCapture: () => focus(client, reference),
  };
}

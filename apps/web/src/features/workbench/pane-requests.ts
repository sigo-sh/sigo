import type { TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { PanePosition } from "./workspace-position.ts";

// 弹窗和拆分操作在当前标签内交还 DOM 焦点；跨场景目标统一经窗口交接。
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

interface PaneFocusRequest extends PanePosition {
  environmentId: string;
  coreId: string;
}

let focusRequest: PaneFocusRequest | undefined;

export function requestPaneFocus(request: PaneFocusRequest) {
  focusRequest = request;
  notify();
}

export function usePaneFocusRequest(reference: TerminalReference, pane: PanePosition | undefined) {
  return useSyncExternalStore(subscribe, () => {
    const request = focusRequest;
    return request &&
      pane &&
      reference.environmentId === request.environmentId &&
      reference.coreId === request.coreId &&
      pane.spaceId === request.spaceId &&
      pane.tabId === request.tabId &&
      pane.paneId === request.paneId
      ? request
      : undefined;
  });
}

function clearPaneFocus() {
  focusRequest = undefined;
  notify();
}

/** 窗格拿到焦点后撤掉请求，之后重新挂载不再抢焦点。 */
export function settlePaneFocus(request: PaneFocusRequest): void {
  if (focusRequest === request) clearPaneFocus();
}

/** 能在右侧打开已有终端的地方：主区那个 core 的焦点窗格。 */
export interface SplitBeside {
  environmentId: string;
  coreId: string;
  split: (address: string) => void;
}

let splitBeside: SplitBeside | undefined;

/** ⌘K 读：此刻能不能把终端开在焦点窗格右侧，能的话开在哪台电脑的哪个 core。 */
export function useSplitBeside(): SplitBeside | undefined {
  return useSyncExternalStore(subscribe, () => splitBeside);
}

/** 主区登记：焦点窗格能拆分时给出所在 core；`place` 为空表示现在不能拆。 */
export function useProvideSplitBeside(
  place: { environmentId: string; coreId: string } | undefined,
  split: (address: string) => void,
): void {
  const run = useEffectEvent(split);
  const environmentId = place?.environmentId;
  const coreId = place?.coreId;
  useEffect(() => {
    if (!environmentId || !coreId) return;
    const current: SplitBeside = { environmentId, coreId, split: (address) => run(address) };
    splitBeside = current;
    notify();
    return () => {
      if (splitBeside !== current) return;
      splitBeside = undefined;
      notify();
    };
  }, [environmentId, coreId]);
}

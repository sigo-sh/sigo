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
  input: boolean;
  navigation?: {
    target: HTMLElement;
    resumeSource?: (() => void) | undefined;
  };
}

let focusRequest: PaneFocusRequest | undefined;
const pausedInputs = new WeakMap<Element, object>();
const paneInputSuspensions = new WeakMap<Element, () => void>();

/** 每个终端会话按实际视口提供同步撤权，重连前后共用同一视口上的暂停状态。 */
export function registerPaneInputSuspension(viewport: Element, suspend: () => void) {
  paneInputSuspensions.set(viewport, suspend);
  return () => {
    if (paneInputSuspensions.get(viewport) === suspend) paneInputSuspensions.delete(viewport);
  };
}

export function paneInputPaused(viewport: Element) {
  return pausedInputs.has(viewport);
}

export function pausePaneInput(viewport: Element) {
  const token = {};
  pausedInputs.set(viewport, token);
  paneInputSuspensions.get(viewport)?.();
  return () => {
    if (pausedInputs.get(viewport) === token) pausedInputs.delete(viewport);
  };
}

/** 请某个窗格（按布局里的窗格 id）在挂上或已挂着时拿到焦点。后一次请求覆盖前一次。 */
export function requestPaneFocus(
  pane: Omit<PaneFocusRequest, "input" | "navigation">,
  input = false,
  navigation?: PaneFocusRequest["navigation"],
): void {
  focusRequest?.navigation?.resumeSource?.();
  focusRequest = { ...pane, input, ...(navigation && { navigation }) };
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

/** 窗格拿到焦点后撤掉请求，之后重新挂载不再抢焦点。 */
export function settlePaneFocus(request: PaneFocusRequest): void {
  if (focusRequest !== request) return;
  focusRequest = undefined;
  request.navigation?.resumeSource?.();
  notify();
}

/** 用户已去往其他窗格或标签时，作废仍在等待的导航焦点请求。 */
export function cancelPaneNavigation(focused?: string) {
  const request = focusRequest;
  if (request?.navigation && request.paneId !== focused) settlePaneFocus(request);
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

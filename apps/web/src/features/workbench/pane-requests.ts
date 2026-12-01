import type { TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

// 主区窗格之外（新建终端弹窗、⌘K）对窗格提的请求。侧栏和主区是兄弟组件，新窗格还可能在换 Space 或换 core
// 之后才挂上，所以请求放在模块里，由窗格区订阅：
// - 聚焦请求：新建终端或 Space 后，把 DOM 焦点交给新窗格的终端；取消弹窗、打开前的元素已不在时交还焦点窗格。
// - 在右侧打开：⌘K 里对已有终端按 ⌘↵，由主区拆分焦点窗格（split-pane intent）。
// - 终端页聚焦：Inbox 点开、⌘K 选中的终端在单个终端页挂上后拿到焦点（终端页可能等目录重读完才挂上）。

const listeners = new Set<() => void>();
/** 挂载中的主区订阅新到的聚焦请求：请求时先切到目标窗格所在的标签（SIGO-199 review K3）。 */
const focusRequests = new Set<(paneId: string) => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

interface PaneFocusRequest {
  paneId: string;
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
  paneId: string,
  input = false,
  navigation?: PaneFocusRequest["navigation"],
): void {
  focusRequest?.navigation?.resumeSource?.();
  focusRequest = { paneId, input, ...(navigation && { navigation }) };
  notify();
  for (const listener of focusRequests) listener(paneId);
}

/** 主区订阅挂载之后到达的聚焦请求；卸载时取消订阅。 */
export function subscribePaneFocusRequests(listener: (paneId: string) => void): () => void {
  focusRequests.add(listener);
  return () => focusRequests.delete(listener);
}

/** 当前等着拿焦点的窗格 id（不订阅；窗格区挂上时据此选中新窗格所在的标签）。 */
export function pendingPaneFocus(): string | undefined {
  return focusRequest?.paneId;
}

/** 目标视口订阅尚未兑现的焦点请求。 */
export function usePaneFocusRequest(paneId: string | undefined) {
  return useSyncExternalStore(subscribe, () =>
    focusRequest?.paneId === paneId ? focusRequest : undefined,
  );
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

let terminalFocusRequest: string | undefined;

/** 单个终端页的聚焦请求按终端身份记：环境、core、终端地址。 */
function terminalFocusKey(reference: TerminalReference): string {
  return JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
}

/**
 * 请这个终端的单个终端页在挂上（或已挂着）时拿到焦点：Inbox 点开、⌘K 选中终端后，焦点不留在链接或 body 上，
 * 接着按的键直接进终端。⌘J 在侧栏收起时也走这里。后一次请求覆盖前一次。
 */
export function requestTerminalFocus(reference: TerminalReference): void {
  terminalFocusRequest = terminalFocusKey(reference);
  notify();
}

/**
 * ⌘J 打开终端：焦点按约定留在侧栏条目上。终端视图挂上时本来就不抢焦点，这里只撤掉
 * 还等着的终端页聚焦请求（后一次请求覆盖前一次），免得它把焦点拿走。
 */
export function holdSidebarFocus(): void {
  terminalFocusRequest = undefined;
  notify();
}

/** 这个终端的单个终端页有没有等着拿焦点。 */
export function useTerminalFocusRequest(reference: TerminalReference): boolean {
  const key = terminalFocusKey(reference);
  return useSyncExternalStore(subscribe, () => terminalFocusRequest === key);
}

/** 终端页拿到焦点后撤掉请求，之后重新挂载（断线恢复）不再抢焦点。 */
export function settleTerminalFocus(reference: TerminalReference): void {
  if (terminalFocusRequest !== terminalFocusKey(reference)) return;
  terminalFocusRequest = undefined;
  notify();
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

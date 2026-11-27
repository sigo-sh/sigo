import type { TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

// 主区窗格之外（新建终端弹窗、⌘K）对窗格提的请求。侧栏和主区是兄弟组件，新窗格还可能在换 Space 或换 core
// 之后才挂上，所以请求放在模块里，由窗格区订阅：
// - 聚焦请求：新建终端或 Space 后，把 DOM 焦点交给新窗格的终端；取消弹窗、打开前的元素已不在时交还焦点窗格。
// - 在右侧打开：⌘K 里对已有终端按 ⌘↵，由主区拆分焦点窗格（split-pane intent）。
// - 终端页聚焦：Inbox 点开、⌘K 选中的终端在单个终端页挂上后拿到焦点（终端页可能等目录重读完才挂上）。

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let focusRequest: string | undefined;

/** 请某个窗格（按布局里的窗格 id）在挂上或已挂着时拿到焦点。后一次请求覆盖前一次。 */
export function requestPaneFocus(paneId: string): void {
  focusRequest = paneId;
  notify();
}

/** 当前等着拿焦点的窗格 id（不订阅；窗格区挂上时据此选中新窗格所在的标签）。 */
export function pendingPaneFocus(): string | undefined {
  return focusRequest;
}

/** 当前等着拿焦点的窗格 id。 */
export function usePaneFocusRequest(): string | undefined {
  return useSyncExternalStore(subscribe, () => focusRequest);
}

/** 窗格拿到焦点后撤掉请求，之后重新挂载不再抢焦点。 */
export function settlePaneFocus(paneId: string): void {
  if (focusRequest !== paneId) return;
  focusRequest = undefined;
  notify();
}

let terminalFocusRequest: string | undefined;

/** 单个终端页的聚焦请求按终端身份记：环境、core、终端地址。 */
function terminalFocusKey(reference: TerminalReference): string {
  return JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
}

/**
 * 请这个终端的单个终端页在挂上（或已挂着）时拿到焦点：Inbox 点开、⌘K 选中终端后，焦点不留在链接或 body 上，
 * 接着按的键直接进终端。⌘J 不提这个请求，焦点按约定留在侧栏条目上。后一次请求覆盖前一次。
 */
export function requestTerminalFocus(reference: TerminalReference): void {
  terminalFocusRequest = terminalFocusKey(reference);
  sidebarFocusHold = undefined;
  notify();
}

let sidebarFocusHold: string | undefined;

/**
 * ⌘J 打开这个终端：焦点按约定留在侧栏条目上，终端页打开时不把焦点留给自己（Ghostty 的 open 会自己聚焦两次）。
 * 后一次请求（这里或 requestTerminalFocus）覆盖前一次。
 */
export function holdSidebarFocus(reference: TerminalReference): void {
  sidebarFocusHold = terminalFocusKey(reference);
  terminalFocusRequest = undefined;
  notify();
}

/** 终端打开时取走 ⌘J 的焦点约定；只生效一次，之后断线重连不再管焦点。 */
export function takeSidebarFocusHold(reference: TerminalReference): boolean {
  if (sidebarFocusHold !== terminalFocusKey(reference)) return false;
  sidebarFocusHold = undefined;
  return true;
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

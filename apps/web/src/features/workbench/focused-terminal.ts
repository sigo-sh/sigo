import { useSyncExternalStore } from "react";

// 主区此刻焦点终端的 cwd（SIGO-197）：「＋」新建 Space 时用它作为目标机上的启动目录。
// 只有主区那一个 core 有焦点；换 Space、换标签、打开单个终端页都会更新。侧栏和 ⌘K 与主区是兄弟组件，
// 请求放在模块里，和 pane-requests 一样由主区登记、侧栏读取。

export interface FocusedTerminal {
  environmentId: string;
  coreId: string;
  address: string;
  cwd: string | null;
}

const listeners = new Set<() => void>();
let focused: FocusedTerminal | undefined;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function same(left: FocusedTerminal | undefined, right: FocusedTerminal | undefined) {
  return (
    left?.environmentId === right?.environmentId &&
    left?.coreId === right?.coreId &&
    left?.address === right?.address &&
    left?.cwd === right?.cwd
  );
}

/** 主区登记焦点终端；`undefined` 表示现在没有可复用的目录。 */
export function publishFocusedTerminal(next: FocusedTerminal | undefined): void {
  if (same(focused, next)) return;
  focused = next;
  notify();
}

/** 只撤掉自己登记的那一项（换 core、离开终端页时别把别人的覆盖掉）。 */
export function clearFocusedTerminal(match: {
  environmentId: string;
  coreId: string;
  address: string;
}): void {
  if (
    focused?.environmentId === match.environmentId &&
    focused.coreId === match.coreId &&
    focused.address === match.address
  )
    publishFocusedTerminal(undefined);
}

/** 目标机上焦点终端的实际 cwd；不在那台 core 上或读不到 cwd 时为空，由环境退回主目录。 */
export function focusedTerminalCwd(environmentId: string, coreId: string): string | undefined {
  if (focused?.environmentId !== environmentId || focused.coreId !== coreId) return undefined;
  return focused.cwd ?? undefined;
}

export function useFocusedTerminalCwd(environmentId: string, coreId: string): string | undefined {
  return useSyncExternalStore(subscribe, () => focusedTerminalCwd(environmentId, coreId));
}

/** 当前焦点终端（含 core）：⌘K 新建 Space 要落在它所在的 core 上。 */
export function useFocusedTerminal(): FocusedTerminal | undefined {
  return useSyncExternalStore(subscribe, () => focused);
}

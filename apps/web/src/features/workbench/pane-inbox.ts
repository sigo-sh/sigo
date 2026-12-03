import type { InboxEntry, TerminalReference } from "@sigo/terminals/contract";
import { createContext, use, useSyncExternalStore } from "react";

import { paneAttention, paneEntry } from "./pane-status.ts";

// 窗格读自己终端的 Inbox 条目（SIGO-298 偏差 3）：全部标签常挂（ADR-0028），Inbox 数组整体当 props 传下去时，
// 任何一条变化都会让全部标签面板重渲染。这里把条目放进工作区自己的 store，每个窗格只订阅自己终端那一份；
// 没变的窗格拿到同一个对象，不重渲染。

export interface PaneInboxState {
  /** 窗格终端在 Inbox 里的条目；没上报过状态的终端没有条目。 */
  readonly entry: InboxEntry | undefined;
  /** 等你回复条：终端在等你处理时的进入时间与「还有 N 个在等你」。 */
  readonly attention: { since: number | null; others: number } | undefined;
}

const NONE: PaneInboxState = { entry: undefined, attention: undefined };

function referenceKey({ environmentId, coreId, address }: TerminalReference) {
  return JSON.stringify([environmentId, coreId, address]);
}

function sameState(a: PaneInboxState, b: PaneInboxState) {
  return (
    a.entry === b.entry &&
    a.attention?.since === b.attention?.since &&
    a.attention?.others === b.attention?.others
  );
}

/** 一个工作区的 Inbox 条目，按终端给出窗格要的那一份（React-free）。 */
export class PaneInbox {
  #entries: readonly InboxEntry[] = [];
  #states = new Map<string, PaneInboxState>();
  readonly #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** 换上新的条目：读过的终端各自重算，没变的保留原对象。 */
  set(entries: readonly InboxEntry[]): void {
    if (entries === this.#entries) return;
    this.#entries = entries;
    const previous = this.#states;
    this.#states = new Map();
    for (const [key, state] of previous) {
      const [environmentId, coreId, address] = JSON.parse(key) as [string, string, string];
      const next = this.#compute({ environmentId, coreId, address });
      this.#states.set(key, sameState(state, next) ? state : next);
    }
    for (const listener of this.#listeners) listener();
  }

  read(reference: TerminalReference): PaneInboxState {
    if (!reference.address) return NONE;
    const key = referenceKey(reference);
    const known = this.#states.get(key);
    if (known) return known;
    const state = this.#compute(reference);
    this.#states.set(key, state);
    return state;
  }

  #compute(reference: TerminalReference): PaneInboxState {
    const entry = paneEntry(this.#entries, reference);
    if (!entry) return NONE;
    return { entry, attention: paneAttention(this.#entries, reference) };
  }
}

export const PaneInboxContext = createContext<PaneInbox | undefined>(undefined);

const EMPTY = new PaneInbox();

/** 窗格终端的 Inbox 条目：只在这一份变化时重渲染。 */
export function usePaneInbox(reference: TerminalReference): PaneInboxState {
  const inbox = use(PaneInboxContext) ?? EMPTY;
  return useSyncExternalStore(inbox.subscribe, () => inbox.read(reference));
}

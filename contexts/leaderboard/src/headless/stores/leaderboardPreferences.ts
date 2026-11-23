// Leaderboard 偏好：storage 由壳在启动期注入（web 注 localStorage；mobile 注同步 kv-store 适配器）。
// 未注入或 storage 抛错时退化为本会话内存态，不阻断交互。
import { useSyncExternalStore } from "react";

import {
  DEFAULT_LEADERBOARD_ORDERING,
  nextLeaderboardOrdering,
  type LeaderboardOrdering,
  type LeaderboardSortKey,
} from "../../application/projectLeaderboardOrdering";
import { DEFAULT_LEADERBOARD_WINDOW, type LeaderboardWindow } from "../../domain/LeaderboardWindow";
import {
  LEADERBOARD_ORDERING_STORAGE_KEY,
  parseLeaderboardOrderingPreference,
  serializeLeaderboardOrderingPreference,
} from "../../infrastructure/leaderboardOrderingPreferenceWire";
import {
  LEADERBOARD_WINDOW_STORAGE_KEY,
  parseLeaderboardWindowPreference,
} from "../../infrastructure/leaderboardWindowPreferenceWire";

/**
 * 壳注入的同步字符串 storage。每次 snapshot 都直读 storage（与偏好在别处被改写保持一致），
 * 故只收同步实现；`subscribe` 可选，用于跨实例变更通知（如 mobile 异步预取落地）。
 */
export interface LeaderboardPreferenceStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly subscribe?: (key: string, onChange: () => void) => () => void;
  /** 可选：注入时按本 context 的键清单调用，壳的异步预取底座据此预取（键名不出 context，SIGLA-1323）。 */
  readonly preload?: (keys: readonly string[]) => void;
}

const listeners = new Set<() => void>();
let storage: LeaderboardPreferenceStorage | undefined;
// storage 变更通知在注入时挂一次、换注入时随之切换，不随消费方挂载重复订阅。
let unsubscribeStorage: (() => void) | undefined;
let sessionOrdering: LeaderboardOrdering = DEFAULT_LEADERBOARD_ORDERING;
let sessionWindow: LeaderboardWindow = DEFAULT_LEADERBOARD_WINDOW;
// 上次解析过的原始串：原串未变就复用同一 ordering 引用，满足 useSyncExternalStore 的 snapshot 稳定性。
let lastRaw: string | null | undefined;
let lastWindowRaw: string | null | undefined;

function notify(): void {
  for (const listener of listeners) listener();
}

function readOrdering(): LeaderboardOrdering {
  if (storage === undefined) return sessionOrdering;
  try {
    const raw = storage.getItem(LEADERBOARD_ORDERING_STORAGE_KEY);
    if (raw !== lastRaw) {
      lastRaw = raw;
      sessionOrdering = parseLeaderboardOrderingPreference(raw);
    }
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
  return sessionOrdering;
}

function selectSortKey(key: LeaderboardSortKey): void {
  sessionOrdering = nextLeaderboardOrdering(readOrdering(), key);
  try {
    const raw = serializeLeaderboardOrderingPreference(sessionOrdering);
    storage?.setItem(LEADERBOARD_ORDERING_STORAGE_KEY, raw);
    lastRaw = raw;
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 壳在启动期注入平台 storage；已挂载的消费方立即按新 storage 重读。 */
export function bindLeaderboardPreferenceStorage(
  next: LeaderboardPreferenceStorage | undefined,
): void {
  unsubscribeStorage?.();
  storage = next;
  next?.preload?.([LEADERBOARD_ORDERING_STORAGE_KEY, LEADERBOARD_WINDOW_STORAGE_KEY]);
  const subscriptions: (() => void)[] = [];
  for (const key of [LEADERBOARD_ORDERING_STORAGE_KEY, LEADERBOARD_WINDOW_STORAGE_KEY]) {
    try {
      const unsubscribe = next?.subscribe?.(key, notify);
      if (unsubscribe !== undefined) subscriptions.push(unsubscribe);
    } catch {
      // storage 不支持通知时仍可读取偏好与切换。
    }
  }
  unsubscribeStorage = () => {
    for (const unsubscribe of subscriptions) {
      try {
        unsubscribe();
      } catch {
        // 旧 storage 不可用时仍允许换注入。
      }
    }
  };
  sessionOrdering = DEFAULT_LEADERBOARD_ORDERING;
  sessionWindow = DEFAULT_LEADERBOARD_WINDOW;
  lastRaw = undefined;
  lastWindowRaw = undefined;
  notify();
}

/** 当前排序 + 列头切换：换列从升序起，同列升降翻转（`nextLeaderboardOrdering`），选择即落盘。 */
export function useLeaderboardOrdering(): readonly [
  LeaderboardOrdering,
  (key: LeaderboardSortKey) => void,
] {
  const ordering = useSyncExternalStore(subscribe, readOrdering, readOrdering);
  return [ordering, selectSortKey];
}

function readWindow(): LeaderboardWindow {
  if (storage === undefined) return sessionWindow;
  try {
    const raw = storage.getItem(LEADERBOARD_WINDOW_STORAGE_KEY);
    if (raw !== lastWindowRaw) {
      lastWindowRaw = raw;
      sessionWindow = parseLeaderboardWindowPreference(raw);
    }
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
  return sessionWindow;
}

function selectWindow(window: LeaderboardWindow): void {
  sessionWindow = window;
  try {
    storage?.setItem(LEADERBOARD_WINDOW_STORAGE_KEY, window);
    lastWindowRaw = window;
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
  notify();
}

export function useLeaderboardWindow(): readonly [
  LeaderboardWindow,
  (window: LeaderboardWindow) => void,
] {
  const window = useSyncExternalStore(subscribe, readWindow, readWindow);
  return [window, selectWindow];
}

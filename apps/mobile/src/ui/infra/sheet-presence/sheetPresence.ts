// sheet 在场与遮挡的全局观察面——只汇总「有没有 sheet / 是否实际盖满页面 / 何时全部关闭」，
// 不承载业务内容与状态。用自建外部 store 代替 zustand，避免为这一个信号增加依赖。
import { useSyncExternalStore } from "react";

export interface SheetPresence {
  /** 已向原生发出呈现、尚未收到关闭完成（呈现中 / 在场 / 关闭中）。 */
  readonly active: boolean;
  /** sheet 顶边按实际位置盖满了背后页面（半高 sheet 为 false）。 */
  readonly covering: boolean;
  /** 叠放父层的发布源 id；根层为 null。 */
  readonly parentId: string | null;
  /** 让出呈现位：互不相关的新 sheet 要呈现时请本源关闭（结果按取消结算）。 */
  readonly release?: () => void;
}

interface PresenceState {
  readonly entries: Readonly<Record<string, SheetPresence>>;
}

type Listener = () => void;
type TransitionListener = (state: PresenceState, previous: PresenceState) => void;

let state: PresenceState = { entries: {} };
const listeners = new Set<Listener>();
const transitionListeners = new Set<TransitionListener>();

function publish(next: PresenceState): void {
  const previous = state;
  state = next;
  listeners.forEach((listener) => listener());
  transitionListeners.forEach((listener) => listener(state, previous));
}

export function publishSheetPresence(id: string, presence: SheetPresence): void {
  publish({ entries: { ...state.entries, [id]: presence } });
}

export function withdrawSheetPresence(id: string): void {
  if (!(id in state.entries)) return;
  const rest = Object.fromEntries(
    Object.entries(state.entries).filter(([key]) => key !== id),
  );
  publish({ entries: rest });
}

/** 发布源上报：既不在场也不遮挡即撤销条目，否则发布。 */
export function reportSheetPresence(id: string, presence: SheetPresence): void {
  if (!presence.active && !presence.covering) withdrawSheetPresence(id);
  else publishSheetPresence(id, presence);
}

function anyActive(entries: PresenceState["entries"]): boolean {
  return Object.values(entries).some((entry) => entry.active);
}

function anyCovering(entries: PresenceState["entries"]): boolean {
  return Object.values(entries).some((entry) => entry.covering);
}

const subscribe = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = (): PresenceState => state;

/** 命令式读「当前是否有 sheet 在场」。 */
export function isSheetOpen(): boolean {
  return anyActive(state.entries);
}

export function useIsSheetOpen(): boolean {
  return anyActive(useSyncExternalStore(subscribe, getSnapshot, getSnapshot).entries);
}

/** 背后页面是否被 sheet 整块盖住（与「开着」是两回事）。 */
export function useIsSheetOccludingScreen(): boolean {
  return anyCovering(useSyncExternalStore(subscribe, getSnapshot, getSnapshot).entries);
}

/** 订阅「全部 sheet 关闭」：在场集合从非空变为空时回调。返回退订函数。 */
export function subscribeSheetIdle(listener: () => void): () => void {
  const transition: TransitionListener = (next, previous) => {
    if (!anyActive(next.entries) && anyActive(previous.entries)) listener();
  };
  transitionListeners.add(transition);
  return () => transitionListeners.delete(transition);
}

const TEST_OCCLUDER_ID = "test-occluder";

/** 测试直写遮挡态；生产里遮挡只由 sheet 实际位置驱动。 */
export function setSheetOccludingScreen(occluding: boolean): void {
  if (occluding) {
    publishSheetPresence(TEST_OCCLUDER_ID, { active: false, covering: true, parentId: null });
  } else {
    withdrawSheetPresence(TEST_OCCLUDER_ID);
  }
}

function ancestorsOf(id: string, parentId: string | null, entries: PresenceState["entries"]) {
  const ancestors = new Set<string>();
  let cursor = parentId;
  while (cursor !== null && !ancestors.has(cursor) && cursor !== id) {
    ancestors.add(cursor);
    cursor = entries[cursor]?.parentId ?? null;
  }
  return ancestors;
}

function blockersOf(id: string, parentId: string | null, entries: PresenceState["entries"]) {
  const ancestors = ancestorsOf(id, parentId, entries);
  return Object.entries(entries).filter(
    ([otherId, entry]) => entry.active && otherId !== id && !ancestors.has(otherId),
  );
}

/** 还在等呈现位的请求的撤销口（`dismissAllSheets` 用）。 */
const pendingSlotRevokers = new Set<() => void>();

/** 整栈收起：请全部在场 sheet 关闭（结果按取消结算），等呈现位的请求立即撤销。 */
export function dismissAllSheets(): void {
  [...pendingSlotRevokers].forEach((revoke) => revoke());
  for (const entry of Object.values(state.entries)) {
    if (entry.active) entry.release?.();
  }
}

export interface PresentationSlot {
  /** 其他无关 sheet 全部收到原生关闭完成后 resolve；`abort` 后永不 resolve。 */
  readonly ready: Promise<void>;
  readonly abort: () => void;
}

/**
 * 申请呈现位：叠放父链上的 sheet 保留，其余在场 sheet 一律请其让出，
 * 等它们的原生关闭完成事件都到齐再放行。
 */
export function acquirePresentationSlot(
  id: string,
  parentId: string | null,
  onRevoked: () => void = () => undefined,
): PresentationSlot {
  let aborted = false;
  let unsubscribe: (() => void) | null = null;
  const released = new Set<string>();
  const revoke = () => onRevoked();
  pendingSlotRevokers.add(revoke);

  const ready = new Promise<void>((resolve) => {
    const check = (entries: PresenceState["entries"]): boolean => {
      if (aborted) return true;
      const blockers = blockersOf(id, parentId, entries);
      if (blockers.length === 0) {
        pendingSlotRevokers.delete(revoke);
        resolve();
        return true;
      }
      for (const [blockerId, entry] of blockers) {
        if (released.has(blockerId)) continue;
        released.add(blockerId);
        entry.release?.();
      }
      return false;
    };
    if (check(state.entries)) return;
    const transition: TransitionListener = (next) => {
      if (check(next.entries)) {
        transitionListeners.delete(transition);
        unsubscribe = null;
      }
    };
    transitionListeners.add(transition);
    unsubscribe = () => transitionListeners.delete(transition);
  });

  return {
    ready,
    abort: () => {
      aborted = true;
      pendingSlotRevokers.delete(revoke);
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}

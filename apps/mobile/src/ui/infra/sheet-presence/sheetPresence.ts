// sheet 在场与遮挡的全局观察面（ADR-0233）——只汇总「有没有 sheet / 是否实际盖满页面 / 何时全部关闭」这几个
// 信号，供反馈 defer-until-idle、壳级数据需求边界（ADR-0148）和呈现顺序协调读取。**不承载业务内容与业务状态**：
// 条目里没有 ReactNode，sheet 实例与结果仍归各自功能（`useSheet` + `<Sheet>`）。
//
// 每个发布源一个条目：功能自持的原生 sheet 各占一个（按 `useId`）。
//
// 叶子模块：只依赖 zustand，`platform/feedback` 经注入读它（见 `Sheet.tsx` 的 `connectFeedbackSheetGate`），不会成环。
import { create } from "zustand";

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

const usePresenceStore = create<PresenceState>(() => ({ entries: {} }));

export function publishSheetPresence(id: string, presence: SheetPresence): void {
  usePresenceStore.setState((state) => ({ entries: { ...state.entries, [id]: presence } }));
}

export function withdrawSheetPresence(id: string): void {
  usePresenceStore.setState((state) => {
    if (!(id in state.entries)) return state;
    const { [id]: _removed, ...rest } = state.entries;
    return { entries: rest };
  });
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

/** 命令式读「当前是否有 sheet 在场」——给壳级横切（feedback defer-until-idle）用。 */
export function isSheetOpen(): boolean {
  return anyActive(usePresenceStore.getState().entries);
}

export function useIsSheetOpen(): boolean {
  return usePresenceStore((state) => anyActive(state.entries));
}

/**
 * 背后页面是否被 sheet **整块盖住**（ADR-0148）——与「开着」是两回事：半高 sheet 开着时页面上半截
 * 仍看得见，必须保持实时；只有按实际位置顶到状态栏才算盖住，一往下走就不算。
 */
export function useIsSheetOccludingScreen(): boolean {
  return usePresenceStore((state) => anyCovering(state.entries));
}

/**
 * 订阅「全部 sheet 关闭」：在场集合从非空变为空（最后一张收到原生关闭完成）时回调。原地换内容、
 * 关一张紧接着开另一张的叠放不会触发。返回退订函数。
 */
export function subscribeSheetIdle(listener: () => void): () => void {
  return usePresenceStore.subscribe((state, prev) => {
    if (!anyActive(state.entries) && anyActive(prev.entries)) listener();
  });
}

const TEST_OCCLUDER_ID = "test-occluder";

/** 测试直写遮挡态（经 `ui/testing` 门暴露）：生产里遮挡只由 sheet 的实际位置驱动。 */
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

/**
 * 整栈收起：请全部在场 sheet 关闭（结果按取消结算），等呈现位的请求立即撤销、永不呈现。
 * 给离场类横切用——账户切换 / 移除时，打开着与排队中的 sheet 都对着旧账户，不能在新账户上接续。
 */
export function dismissAllSheets(): void {
  [...pendingSlotRevokers].forEach((revoke) => revoke());
  for (const entry of Object.values(usePresenceStore.getState().entries)) {
    if (entry.active) entry.release?.();
  }
}

export interface PresentationSlot {
  /** 其他无关 sheet 全部收到原生关闭完成后 resolve；`abort` 后永不 resolve。 */
  readonly ready: Promise<void>;
  readonly abort: () => void;
}

/**
 * 申请呈现位：叠放父链上的 sheet 保留（父表单打开子选择器），其余在场 sheet 一律请其让出，
 * 等它们的**原生关闭完成事件**都到齐再放行——不用定时器猜关闭何时结束。
 */
export function acquirePresentationSlot(
  id: string,
  parentId: string | null,
  /** 等待期间被 `dismissAllSheets` 撤销时回调（调用方据此按取消结算）。 */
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
    if (check(usePresenceStore.getState().entries)) return;
    unsubscribe = usePresenceStore.subscribe((state) => {
      if (check(state.entries)) {
        unsubscribe?.();
        unsubscribe = null;
      }
    });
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

// 线程的落点与跟随（ADR-0229 §5，SIGLA-1898）：DOM 是外部系统，这里集中所有滚动接线，判定在 `threadScroll`（纯函数）。
// - 首次落点：列表挂上的那次提交里、绘制前完成，一律瞬间到位（推送定位 > 阅读锚点 > 贴底，`landingOf`）；
// - 跟随：只在原本贴底时，因内容变高（ResizeObserver）重新贴底；
// - 解除：用户向上的意图——滚轮向上、拖动中往上、选中文字、高度不变时 scrollTop 变小；滚回底部即恢复；
// - 阅读锚点：滚动时记下视口首条 + 偏移，离开线程（卸载 / 页面隐藏）时存进 store（随副本落盘）。
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { VirtualizerHandle } from "virtua";

import { useMessageFocus } from "@sigla/bot";
import { settleMessageFocus } from "@sigla/bot/shell";
import {
  landingOf,
  type ConversationSyncState,
  type ReadingAnchor,
} from "@sigla/conversation-store";

import {
  focusStep,
  followAfterScroll,
  isAtBottom,
  readingAnchorAt,
  type ScrollSample,
} from "./threadScroll";

/** 视口顶边离列表顶部不到这么远就往前翻一页（提前量，翻页结果经 virtua `shift` 锚定，不跳）。 */
const LOAD_OLDER_WITHIN_PX = 600;
/** 落点迟迟不稳（异常长的测量链）也最多藏这么久。 */
const SETTLE_TIMEOUT_MS = 800;

export interface ThreadFollowInput {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly botId: string;
  readonly ids: readonly string[];
  readonly syncState: ConversationSyncState;
  /** 挂载那一刻的阅读锚点（来自 store / 副本）。 */
  readonly readingAnchor: ReadingAnchor | null;
  readonly saveReadingAnchor: (anchor: ReadingAnchor | null) => void;
  /** 列表上方固定占位的高度（virtua `startMargin`）。 */
  readonly startMargin: number;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  /** 离开 / 回到底部（驱动「回到最新」按钮）。 */
  readonly onAwayChange: (away: boolean) => void;
}

export interface ThreadFollow {
  readonly listRef: RefObject<VirtualizerHandle | null>;
  /** 首次落点已稳定：之前列表隐藏、由骨架顶着。 */
  readonly settled: boolean;
  /** 视口首条的下标（算「↑ N 条未读」）；还没滚动过 / 没量出来 = null。 */
  readonly firstVisible: number | null;
  /** 跳到某条（未读入口）：视口顶对齐，解除跟随。 */
  readonly scrollToMessage: (index: number) => void;
}

export function useThreadFollow(input: ThreadFollowInput): ThreadFollow {
  const { scrollRef, botId, ids, syncState, startMargin } = input;
  const listRef = useRef<VirtualizerHandle>(null);
  const following = useRef(true);
  const dragging = useRef(false);
  const sample = useRef<ScrollSample | null>(null);
  const anchor = useRef<ReadingAnchor | null>(null);
  const landed = useRef(false);
  const settledRef = useRef(false);
  const [firstVisible, setFirstVisible] = useState<number | null>(null);
  const focus = useMessageFocus(botId);

  const setFollowing = (next: boolean) => {
    if (following.current === next) return;
    following.current = next;
    input.onAwayChange(!next);
  };

  const stickToBottom = () => {
    const el = scrollRef.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
  };

  const observeScroll = useEffectEvent(() => {
    const el = scrollRef.current;
    const list = listRef.current;
    if (el === null || list === null) return;
    const next = {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
    const prev = sample.current ?? next;
    sample.current = next;
    // 落点稳定前的滚动都是落点自己（virtua 按估算高度逐步校正）带来的，不是用户意图：估算高度下可能途经底部，
    // 若据此恢复跟随，ResizeObserver 会把锚点落点拽到底
    if (!settledRef.current) return;
    setFollowing(
      followAfterScroll({ prev, next, following: following.current, dragging: dragging.current }),
    );
    const index = list.findItemIndex(el.scrollTop);
    setFirstVisible(index);
    anchor.current = following.current
      ? null
      : readingAnchorAt({
          ids,
          index,
          itemOffset: list.getItemOffset(index),
          startMargin,
          scrollTop: el.scrollTop,
        });
    if (input.hasOlder && el.scrollTop < LOAD_OLDER_WITHIN_PX) input.loadOlder();
  });

  const release = useEffectEvent(() => setFollowing(false));

  const onResize = useEffectEvent(() => {
    if (following.current) stickToBottom();
  });

  /** 离开线程：没落过点（还在骨架）不存，免得用 null 盖掉副本里的锚点。 */
  const persistAnchor = useEffectEvent(() => {
    if (landed.current) input.saveReadingAnchor(following.current ? null : anchor.current);
  });

  // 滚动 / 意图 / 尺寸：订阅外部系统
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) release();
    };
    // 滚动条（点在滚动容器本身）与手指拖动；点消息里的按钮不算拖动
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === el || event.pointerType === "touch") dragging.current = true;
    };
    const onPointerUp = () => {
      dragging.current = false;
    };
    const onSelection = () => {
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed && el.contains(selection.anchorNode))
        release();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") persistAnchor();
    };
    const resize = new ResizeObserver(() => onResize());
    resize.observe(el);
    for (const child of el.children) resize.observe(child);
    const onScroll = () => observeScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", persistAnchor);
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", persistAnchor);
    };
  }, [scrollRef]);

  // 定位请求（推送点开 SIGLA-1663 / 跳回原话 SIGLA-2023）在落点之后才到、或目标还没载入：没载入就往前翻页（跨冷归档）直到
  // 找到或翻到头（已删 → 放弃）。翻页结果经 virtua `shift` 锚定，找到后再一次性滚过去。
  const refocus = useEffectEvent(() => {
    if (focus === null || !landed.current) return;
    const step = focusStep({
      messageId: focus.messageId,
      ids,
      synced: syncState === "synced",
      hasOlder: input.hasOlder,
      loadingOlder: input.loadingOlder,
    });
    if (step === "wait") return;
    if (step === "loadOlder") {
      input.loadOlder();
      return;
    }
    settleMessageFocus(focus);
    if (step === "drop") return;
    setFollowing(false);
    listRef.current?.scrollToIndex(ids.indexOf(focus.messageId), { align: "start" });
  });
  const land = useEffectEvent(() => {
    const list = listRef.current;
    if (list === null) return;
    landed.current = true;
    // 定位目标不在已载入的消息里：先按锚点 / 贴底落点，往前翻页找它的事交给下面的 effect
    const landing = landingOf({
      focusMessageId: focus?.messageId ?? null,
      anchor: input.readingAnchor,
      messageIds: ids,
    });
    if (focus !== null && landing.kind !== "focus") refocus();
    if (landing.kind === "bottom") {
      following.current = true;
      stickToBottom();
      return;
    }
    setFollowing(false);
    const index = ids.indexOf(landing.messageId);
    if (landing.kind === "focus") {
      if (focus !== null) settleMessageFocus(focus);
      list.scrollToIndex(index, { align: "start" });
      return;
    }
    anchor.current = { messageId: landing.messageId, offset: landing.offset };
    list.scrollToIndex(index, { align: "start", offset: -landing.offset });
  });

  // 首次落点：列表只在有内容时才挂，所以挂载即「首次出现内容」。virtua 在自己的 layout effect 里用微任务接上外部滚动容器，
  // 这里排在它后面——仍在同一任务里、绘制之前。
  // virtua 要等 ResizeObserver 报来视口高度才渲染条目、再量出真实高度，头几帧条目要么没有、要么还在顶部：列表先隐藏
  // （仍参与排版与测量），等落点稳定——视口量出来了、（贴底时）已贴底、滚动位置与内容高度连续两帧不变——再一次性显出。
  // 否则会出现「先在顶部再跳到底」的那一帧。
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    let frame = 0;
    let last = "";
    const started = performance.now();
    const watch = () => {
      const el = scrollRef.current;
      const list = listRef.current;
      if (el === null || list === null) return;
      const signature = `${el.scrollTop}|${el.scrollHeight}`;
      const ready = list.viewportSize > 0 && (!following.current || isAtBottom(el));
      if ((ready && signature === last) || performance.now() - started > SETTLE_TIMEOUT_MS) {
        settledRef.current = true;
        setSettled(true);
        // 落点期间的滚动没算视口首条 / 锚点：稳定时补算一次（未读入口、离开时的锚点都靠它）
        observeScroll();
        return;
      }
      last = signature;
      frame = requestAnimationFrame(watch);
    };
    queueMicrotask(() => {
      land();
      frame = requestAnimationFrame(watch);
    });
    return () => {
      cancelAnimationFrame(frame);
      persistAnchor();
    };
  }, [scrollRef]);

  useEffect(() => {
    refocus();
  }, [focus, syncState, ids.length, input.hasOlder, input.loadingOlder]);

  const scrollToMessage = (index: number) => {
    setFollowing(false);
    listRef.current?.scrollToIndex(index, { align: "start" });
  };

  return { listRef, settled, firstVisible, scrollToMessage };
}

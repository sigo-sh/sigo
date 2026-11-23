// 线程落点的编排（ADR-0229 §5，SIGLA-1899）：何时把列表挂上、首次落点、推送定位（SIGLA-1663）找不到时往前翻。
// 优先级判定在 headless `landingOf`，「现在能不能落」在 `landingPlanOf`；这里只接 React 与列表句柄。
// 消息形状无关（SIGLA-2135）：Bot 线程与私信共用，来源只给 `ThreadSource` 的面；推送定位只属于 Bot（私信传 null）。
import { useEffect, useState, type RefObject } from "react";

import type { BotMessageFocus } from "@sigla/bot";
import { settleMessageFocus } from "@sigla/bot/shell";
import type { ConversationLanding } from "@sigla/conversation-store";

import type { FlashListRef } from "../../ui";
import { landingPlanOf } from "./thread/threadScroll";
import type { ThreadSource } from "./thread/threadSource";

/** 推送目标的查找时限（等同步 + 往前翻）：超时就放弃定位、按锚点 / 贴底落，骨架不无限顶着（断线 / 翻页失败）。 */
const FOCUS_SEARCH_TIMEOUT_MS = 6_000;
/** 跳回原话（`searchHistory`）要一页页翻进冷归档：时限放宽，仍兜住断线 / 翻页失败。 */
const HISTORY_SEARCH_TIMEOUT_MS = 30_000;

export interface InitialLanding {
  readonly landing: ConversationLanding;
  /** 首次落点消费掉的那次推送定位（之后再来的定位走滚动，不重挂列表）。 */
  readonly focus: BotMessageFocus | null;
}

export function useThreadLanding<M extends { readonly id: string }, B>({
  thread,
  focus,
  listRef,
  insetTop,
}: {
  thread: ThreadSource<M, B>;
  focus: BotMessageFocus | null;
  listRef: RefObject<FlashListRef<M> | null>;
  insetTop: number;
}): InitialLanding | null {
  const { messages, syncState, hasOlder, readingAnchor, loadOlder } = thread;
  const ids = messages.map((message) => message.id);
  // 超时的那一次定位（对象身份）：新来的定位重新计时
  const [expired, setExpired] = useState<BotMessageFocus | null>(null);
  useEffect(() => {
    if (focus === null) return;
    const timer = setTimeout(
      () => setExpired(focus),
      focus.searchHistory === true ? HISTORY_SEARCH_TIMEOUT_MS : FOCUS_SEARCH_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [focus]);
  const searching = focus !== null && expired !== focus ? focus : null;
  const plan = landingPlanOf({
    messageIds: ids,
    syncState,
    hasOlder,
    focusMessageId: searching?.messageId ?? null,
    searchHistory: searching?.searchHistory === true,
    anchor: readingAnchor,
  });

  // 首次落点只定一次（列表挂上后 initialScrollIndex 不再生效）：渲染期调整，挂载那次提交就带着落点
  const [initial, setInitial] = useState<InitialLanding | null>(null);
  if (initial === null && plan.kind === "land")
    setInitial({ landing: plan.landing, focus: searching });

  const landingKind = plan.kind === "land" ? plan.landing.kind : null;
  const landingTarget =
    plan.kind === "land" && plan.landing.kind === "focus" ? plan.landing.messageId : null;
  const focusIndex = landingTarget === null ? -1 : ids.indexOf(landingTarget);
  const mounted = initial !== null;
  const initialFocus = initial?.focus ?? null;
  useEffect(() => {
    if (plan.kind === "load_older") {
      // 推送目标还没载入：往前翻（store 自己防重入；翻到一页 messages 变了再判一次）
      loadOlder();
      return;
    }
    if (focus === null || landingKind === null) return;
    // 定位处理完（首次落点已带上 / 找到 / 超时降级）就清掉，别下次进来还定位
    if (!mounted || focus === initialFocus || focusIndex < 0) {
      settleMessageFocus(focus);
      return;
    }
    // 列表已挂上时来的定位（推送点开时本屏已开着）：等这一帧布局完滚过去，目标顶边停在导航栏下沿；滚完才清
    const frame = requestAnimationFrame(() => {
      void listRef.current?.scrollToIndex({
        index: focusIndex,
        animated: false,
        viewOffset: -insetTop,
      });
      settleMessageFocus(focus);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    plan.kind,
    loadOlder,
    focus,
    landingKind,
    focusIndex,
    mounted,
    initialFocus,
    listRef,
    insetTop,
  ]);

  return initial;
}

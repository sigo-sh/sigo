// 线程滚动的纯判定（ADR-0229 §5，SIGLA-1899）：何时落、落点换算成 FlashList 初始滚动、阅读锚点取样。
// 落点优先级本身只在 headless `landingOf` 写一份；这里只决定「现在能不能落」（推送目标不在已载入的消息里时等同步 / 往前翻）。
//
// 坐标约定（与 FlashList v2 源码对齐）：内容绝对偏移 = firstItemOffset（列表顶内边距）+ layout.y；`scrollToIndex` /
// `initialScrollIndexParams` 的 viewOffset 是**加**到目标偏移上的（与 RN FlatList 相反），所以「往下让开 N px」取 -N。
// 列表铺到透明导航栏底下：可读区域的顶边 = 视口顶边 + insetTop。阅读锚点的 offset = 该条顶边相对可读区域顶边的距离。
import { THREAD_PAGE_SIZE } from "@sigla/bot/shell";
import { plainTextOf, type ChatMessageView } from "@sigla/chat-kernel";
import {
  landingOf,
  type ConversationLanding,
  type ConversationSyncState,
  type ReadingAnchor,
} from "@sigla/conversation-store";

/** 推送目标不在已载入的消息里时最多翻到这么多条（首推一页 + 4 页）：推送几乎总指向最新产出，翻不到就降级，别无限翻。 */
export const FOCUS_SEARCH_MAX_MESSAGES = THREAD_PAGE_SIZE * 5;

export type LandingPlan =
  | { readonly kind: "wait" }
  | { readonly kind: "load_older" }
  | { readonly kind: "land"; readonly landing: ConversationLanding };

export function landingPlanOf(input: {
  readonly messageIds: readonly string[];
  readonly syncState: ConversationSyncState;
  readonly hasOlder: boolean;
  /** 待处理的推送定位；null = 没有（或已放弃查找）。 */
  readonly focusMessageId: string | null;
  /** 定位目标可能在很早的历史里（画像「See original message」跳回原话，SIGLA-2024）：翻到找到或翻完，不受推送的翻页上限。 */
  readonly searchHistory?: boolean;
  readonly anchor: ReadingAnchor | null;
}): LandingPlan {
  const { messageIds, syncState, hasOlder, focusMessageId, anchor } = input;
  if (messageIds.length === 0) return { kind: "wait" };
  const landing = landingOf({ focusMessageId, anchor, messageIds });
  if (focusMessageId === null || landing.kind === "focus") return { kind: "land", landing };
  // 副本里没有推送目标：同步前不落（先落副本再跳到目标就是一次跳）
  if (syncState !== "synced") return { kind: "wait" };
  if (hasOlder && (input.searchHistory === true || messageIds.length < FOCUS_SEARCH_MAX_MESSAGES))
    return { kind: "load_older" };
  return { kind: "land", landing };
}

export interface InitialScroll {
  readonly index: number;
  readonly viewOffset: number;
}

/** 落点 → FlashList 的 `initialScrollIndex` + `viewOffset`；贴底 → null（交给 `startRenderingFromBottom`）。 */
export function initialScrollOf(
  landing: ConversationLanding,
  ids: readonly string[],
  insetTop: number,
): InitialScroll | null {
  if (landing.kind === "bottom") return null;
  const index = ids.indexOf(landing.messageId);
  if (index < 0) return null;
  const offset = landing.kind === "anchor" ? landing.offset : 0;
  return { index, viewOffset: -(insetTop + offset) };
}

/**
 * FlashList 回收池键（SIGLA-1675）：user / 短 assistant / 长 assistant 异质行分开。
 * 短泡量高缓存复用到长 markdown 时，`selectable` 嵌套 Text 会把末行在右缘裁掉。
 */
export const LONG_ASSISTANT_CHARS = 480;

export function threadItemTypeOf(message: ChatMessageView): string {
  if (message.author.kind === "human") return "user";
  const text = message.content.reduce(
    (length, block) => (block.type === "text" ? length + plainTextOf(block.text).length : length),
    0,
  );
  return text >= LONG_ASSISTANT_CHARS ? "assistant-long" : "assistant";
}

/**
 * 贴底揭开前的稳定判定：内容高度连续两帧不变才算量稳。
 * `sameFrames` 是「与上一帧高度相同」已累计的帧数（含本帧之前）；返回揭开与否 + 下一帧累计。
 */
export function bottomLandingSettleOf(input: {
  readonly contentHeight: number;
  readonly previousHeight: number;
  readonly sameFrames: number;
  readonly elapsedMs: number;
  readonly timeoutMs: number;
}): { readonly reveal: boolean; readonly sameFrames: number; readonly previousHeight: number } {
  const { contentHeight, previousHeight, elapsedMs, timeoutMs } = input;
  if (elapsedMs >= timeoutMs) {
    return { reveal: true, sameFrames: input.sameFrames, previousHeight: contentHeight };
  }
  if (contentHeight <= 0) {
    return { reveal: false, sameFrames: 0, previousHeight: contentHeight };
  }
  if (contentHeight !== previousHeight) {
    return { reveal: false, sameFrames: 0, previousHeight: contentHeight };
  }
  const sameFrames = input.sameFrames + 1;
  return { reveal: sameFrames >= 2, sameFrames, previousHeight: contentHeight };
}

export interface ScrollSample {
  readonly scrollY: number;
  readonly viewportHeight: number;
  readonly contentHeight: number;
}

/** 贴底：亚像素取整会差 1px 以内。不是「离底多少算看着最新」的阈值。 */
export function isAtBottom(sample: ScrollSample): boolean {
  return sample.contentHeight - sample.scrollY - sample.viewportHeight <= 1;
}

/** 离开时的[[阅读锚点]]：贴底 → null（下次贴底）；否则取可读区域里第一条消息与它顶边的偏移。 */
export function readingAnchorOf(
  input: ScrollSample & {
    readonly ids: readonly string[];
    /** FlashList 的首个可见下标（含被导航栏盖住的那截），从它往后找。 */
    readonly firstVisibleIndex: number;
    readonly layoutOf: (
      index: number,
    ) => { readonly y: number; readonly height: number } | undefined;
    readonly insetTop: number;
    readonly firstItemOffset: number;
  },
): ReadingAnchor | null {
  if (isAtBottom(input)) return null;
  const readableTop = input.scrollY + input.insetTop;
  for (let index = Math.max(0, input.firstVisibleIndex); index < input.ids.length; index++) {
    const layout = input.layoutOf(index);
    const messageId = input.ids[index];
    if (layout === undefined || messageId === undefined) return null;
    const top = input.firstItemOffset + layout.y;
    if (top + layout.height > readableTop) return { messageId, offset: top - readableTop };
  }
  return null;
}

/**
 * 跳到某条消息的请求（群聊置顶条用）：`nonce` 每次点击 +1，所以**同一目标反复点也每次都跳**。
 * 早先只按 id 去重，滚走后再点同一条会被当成「已滚过」而静默不动（SIGLA-2292 修正）。
 */
export interface ThreadScrollRequest {
  readonly id: string;
  readonly nonce: number;
}

/** 这个请求还没被消费过吗（同一 nonce 只消费一次；id 相同、nonce 不同 = 新请求）。 */
export function scrollRequestPending(
  consumedNonce: number | null,
  request: ThreadScrollRequest | null,
): request is ThreadScrollRequest {
  return request !== null && request.nonce !== consumedNonce;
}

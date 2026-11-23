// 线程滚动的纯判定（ADR-0229 §5，SIGLA-1898）：跟随、阅读锚点、往前插入、尺寸缓存。DOM 接线在 `useThreadFollow`。
import type { CacheSnapshot } from "virtua";

import type { ReadingAnchor } from "@sigla/conversation-store";

export interface ScrollSample {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** 贴底：亚像素取整会差 1px 以内（缩放 / 高 DPI）。不是「离底多少算看着最新」的阈值。 */
export function isAtBottom(sample: ScrollSample): boolean {
  return sample.scrollHeight - sample.scrollTop - sample.clientHeight <= 1;
}

/**
 * 一次滚动之后还跟不跟随：滚到底 → 跟随；用户向上的意图 → 解除。向上意图 = 高度不变时 scrollTop 变小，或拖动中
 * （手指 / 滚动条）scrollTop 变小。内容变高变矮、virtua 往前插入的补偿带来的 scrollTop 变化都不算。
 * 滚轮向上与选中文字在事件层直接解除，不经这里。
 */
export function followAfterScroll(input: {
  readonly prev: ScrollSample;
  readonly next: ScrollSample;
  readonly following: boolean;
  readonly dragging: boolean;
}): boolean {
  const { prev, next, following, dragging } = input;
  if (isAtBottom(next)) return true;
  const up = next.scrollTop < prev.scrollTop;
  if (up && (dragging || next.scrollHeight === prev.scrollHeight)) return false;
  return following;
}

/** 视口首条消息 + 它顶边相对视口顶边的偏移（px，向上越出视口为负）。 */
export function readingAnchorAt(input: {
  readonly ids: readonly string[];
  readonly index: number;
  /** 该条在 virtua 列表里的偏移（不含 startMargin）。 */
  readonly itemOffset: number;
  readonly startMargin: number;
  readonly scrollTop: number;
}): ReadingAnchor | null {
  const messageId = input.ids[input.index];
  if (messageId === undefined) return null;
  return { messageId, offset: input.startMargin + input.itemOffset - input.scrollTop };
}

/** 往前插入（翻到更早的消息）：原首条还在、但不再是首条。末尾追加 / 首次 / reset 整份替换都不是。 */
export function isPrepend(previousFirstId: string | undefined, ids: readonly string[]): boolean {
  if (previousFirstId === undefined || ids[0] === previousFirstId) return false;
  return ids.includes(previousFirstId);
}

export interface SizeCacheEntry {
  readonly ids: readonly string[];
  readonly cache: CacheSnapshot;
}

/** virtua 的尺寸缓存按下标存：只在同一份消息（条数与首末一致）上复用，否则会把高度套到别的消息上。 */
export function sizeCacheMatches(entry: SizeCacheEntry, ids: readonly string[]): boolean {
  return (
    entry.ids.length === ids.length && entry.ids[0] === ids[0] && entry.ids.at(-1) === ids.at(-1)
  );
}

export type FocusStep = "scroll" | "loadOlder" | "wait" | "drop";

/**
 * 定位到某条消息（推送点开 / 画像「See message」跳回原话）的下一步：已载入就滚过去；没载入且还有更早的（`loadOlder` 跨冷归档，
 * ADR-0242）就往前翻一页、翻完再判；翻到头仍没有（已删）就放弃。同步前历史不全，先等。
 */
export function focusStep(input: {
  readonly messageId: string;
  readonly ids: readonly string[];
  readonly synced: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
}): FocusStep {
  if (input.ids.includes(input.messageId)) return "scroll";
  if (!input.synced || input.loadingOlder) return "wait";
  return input.hasOlder ? "loadOlder" : "drop";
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

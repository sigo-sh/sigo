import { describe, expect, it } from "vitest";

import { THREAD_PAGE_SIZE } from "@sigla/bot/shell";
import { richTextFromPlain, type ChatMessageView } from "@sigla/chat-kernel";

import {
  bottomLandingSettleOf,
  FOCUS_SEARCH_MAX_MESSAGES,
  initialScrollOf,
  isAtBottom,
  landingPlanOf,
  LONG_ASSISTANT_CHARS,
  readingAnchorOf,
  scrollRequestPending,
  threadItemTypeOf,
} from "./threadScroll";

const ids = ["a", "b", "c", "d"];
const base = {
  messageIds: ids,
  syncState: "synced" as const,
  hasOlder: false,
  focusMessageId: null,
  anchor: null,
};

describe("landingPlanOf（落点走 headless landingOf，壳只决定何时落）", () => {
  it("还没有任何内容 → 等（骨架）", () => {
    expect(landingPlanOf({ ...base, messageIds: [], syncState: "syncing" })).toEqual({
      kind: "wait",
    });
  });

  it("没有推送定位：副本一到就按阅读锚点落，不等同步", () => {
    expect(
      landingPlanOf({ ...base, syncState: "syncing", anchor: { messageId: "b", offset: 3 } }),
    ).toEqual({ kind: "land", landing: { kind: "anchor", messageId: "b", offset: 3 } });
    expect(landingPlanOf({ ...base, syncState: "syncing" })).toEqual({
      kind: "land",
      landing: { kind: "bottom" },
    });
  });

  it("推送定位优先于阅读锚点；目标已在副本里就直接落", () => {
    expect(
      landingPlanOf({
        ...base,
        syncState: "syncing",
        focusMessageId: "c",
        anchor: { messageId: "b", offset: 0 },
      }),
    ).toEqual({ kind: "land", landing: { kind: "focus", messageId: "c" } });
  });

  it("推送目标不在副本里：同步前等（不先落副本再跳）", () => {
    expect(landingPlanOf({ ...base, syncState: "syncing", focusMessageId: "z" })).toEqual({
      kind: "wait",
    });
  });

  it("同步后仍找不到、还有更早的 → 往前翻；翻到上限或翻完 → 降级到锚点 / 贴底", () => {
    expect(landingPlanOf({ ...base, hasOlder: true, focusMessageId: "z" })).toEqual({
      kind: "load_older",
    });
    const many = Array.from({ length: FOCUS_SEARCH_MAX_MESSAGES }, (_, i) => `m${i}`);
    expect(
      landingPlanOf({ ...base, messageIds: many, hasOlder: true, focusMessageId: "z" }),
    ).toEqual({ kind: "land", landing: { kind: "bottom" } });
    expect(
      landingPlanOf({
        ...base,
        focusMessageId: "z",
        anchor: { messageId: "a", offset: 0 },
      }),
    ).toEqual({ kind: "land", landing: { kind: "anchor", messageId: "a", offset: 0 } });
  });

  it("跳回原话（searchHistory）不受翻页上限：翻到找到或翻完（冷归档也在 loadOlder 里，SIGLA-2024）", () => {
    const many = Array.from({ length: FOCUS_SEARCH_MAX_MESSAGES * 3 }, (_, i) => `m${i}`);
    expect(
      landingPlanOf({
        ...base,
        messageIds: many,
        hasOlder: true,
        focusMessageId: "z",
        searchHistory: true,
      }),
    ).toEqual({ kind: "load_older" });
    expect(
      landingPlanOf({ ...base, messageIds: many, focusMessageId: "z", searchHistory: true }),
    ).toEqual({ kind: "land", landing: { kind: "bottom" } });
  });

  it("翻页上限是整页倍数（首推一页 + 若干页）", () => {
    expect(FOCUS_SEARCH_MAX_MESSAGES % THREAD_PAGE_SIZE).toBe(0);
  });
});

describe("initialScrollOf（FlashList initialScrollIndex + viewOffset）", () => {
  it("贴底不给初始下标（交给 startRenderingFromBottom）", () => {
    expect(initialScrollOf({ kind: "bottom" }, ids, 90)).toBeNull();
  });

  it("推送定位：目标顶边停在导航栏下沿（v2 的 viewOffset 是加在偏移上的，向下让开取负）", () => {
    expect(initialScrollOf({ kind: "focus", messageId: "c" }, ids, 90)).toEqual({
      index: 2,
      viewOffset: -90,
    });
  });

  it("阅读锚点：还原离开时该条顶边相对栏下沿的偏移", () => {
    expect(initialScrollOf({ kind: "anchor", messageId: "b", offset: -40 }, ids, 90)).toEqual({
      index: 1,
      viewOffset: -50,
    });
  });
});

describe("threadItemTypeOf（FlashList 回收池）", () => {
  const msg = (author: "human" | "bot", text: string): ChatMessageView => ({
    id: "m",
    seq: null,
    author: { kind: author, id: author },
    content: [{ type: "text", text: richTextFromPlain(text) }],
    replyTo: null,
    reactions: [],
    status: "sent",
    statusReason: null,
    edited: false,
    removed: null,
    underReview: null,
    createdAt: "",
  });

  it("user / 短 assistant / 长 assistant 分池", () => {
    expect(threadItemTypeOf(msg("human", "hi"))).toBe("user");
    expect(threadItemTypeOf(msg("bot", "short"))).toBe("assistant");
    expect(threadItemTypeOf(msg("bot", "x".repeat(LONG_ASSISTANT_CHARS)))).toBe("assistant-long");
  });
});

describe("bottomLandingSettleOf（贴底揭开）", () => {
  it("高度连续两帧不变才揭开；超时强制揭开；高度还在变则清零计数", () => {
    expect(
      bottomLandingSettleOf({
        contentHeight: 1000,
        previousHeight: 1000,
        sameFrames: 1,
        elapsedMs: 0,
        timeoutMs: 1000,
      }),
    ).toEqual({ reveal: true, sameFrames: 2, previousHeight: 1000 });
    expect(
      bottomLandingSettleOf({
        contentHeight: 1200,
        previousHeight: 1000,
        sameFrames: 1,
        elapsedMs: 0,
        timeoutMs: 1000,
      }),
    ).toEqual({ reveal: false, sameFrames: 0, previousHeight: 1200 });
    expect(
      bottomLandingSettleOf({
        contentHeight: 800,
        previousHeight: 800,
        sameFrames: 0,
        elapsedMs: 1000,
        timeoutMs: 1000,
      }),
    ).toEqual({ reveal: true, sameFrames: 0, previousHeight: 800 });
  });
});

describe("isAtBottom", () => {
  it("亚像素误差内算贴底", () => {
    expect(isAtBottom({ scrollY: 999.5, viewportHeight: 500, contentHeight: 1500 })).toBe(true);
    expect(isAtBottom({ scrollY: 900, viewportHeight: 500, contentHeight: 1500 })).toBe(false);
  });
});

describe("readingAnchorOf", () => {
  // 每条 100 高，首条前有 firstItemOffset=94（导航栏 90 + 呼吸位 4）
  const layoutOf = (index: number) => ({ y: index * 100, height: 100 });
  const input = {
    ids,
    firstVisibleIndex: 0,
    layoutOf,
    insetTop: 90,
    firstItemOffset: 94,
    viewportHeight: 300,
    contentHeight: 94 + 400 + 120,
  };

  it("贴底 → null（下次贴底）", () => {
    expect(readingAnchorOf({ ...input, scrollY: 614 - 300 })).toBeNull();
  });

  it("取栏下沿以下第一条可见的消息与它顶边的偏移；被栏整个盖住的跳过", () => {
    // scrollY=110：b 顶边在内容 194 → 视口 84 → 栏下沿 -6；a 底边 194-110=84 < 90 被栏盖住
    expect(readingAnchorOf({ ...input, scrollY: 110 })).toEqual({ messageId: "b", offset: -6 });
  });

  it("从 FlashList 给的首个可见下标（含栏下区域）起往后找", () => {
    expect(readingAnchorOf({ ...input, firstVisibleIndex: 1, scrollY: 0 })).toEqual({
      messageId: "b",
      offset: 104,
    });
  });

  it("没有布局（还没测量）→ null", () => {
    expect(readingAnchorOf({ ...input, layoutOf: () => undefined, scrollY: 50 })).toBeNull();
  });
});

describe("置顶跳转请求（SIGLA-2292 修正）", () => {
  it("同一目标再点一次（nonce +1）仍是待消费的新请求：滚走后再点同一条也会跳", () => {
    const first = { id: "m-3", nonce: 1 };
    expect(scrollRequestPending(null, first)).toBe(true);
    expect(scrollRequestPending(1, first)).toBe(false);
    const again = { id: "m-3", nonce: 2 };
    expect(scrollRequestPending(1, again)).toBe(true);
  });

  it("null 请求不消费、不滚", () => {
    expect(scrollRequestPending(null, null)).toBe(false);
    expect(scrollRequestPending(3, null)).toBe(false);
  });
});

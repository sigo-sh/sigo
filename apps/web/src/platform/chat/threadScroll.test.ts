import { describe, expect, it } from "vitest";

import {
  focusStep,
  followAfterScroll,
  isPrepend,
  readingAnchorAt,
  scrollRequestPending,
  sizeCacheMatches,
  type SizeCacheEntry,
} from "./threadScroll";

const sample = (scrollTop: number, scrollHeight = 2000, clientHeight = 500) => ({
  scrollTop,
  scrollHeight,
  clientHeight,
});

describe("跟随判定（ADR-0229 §5）", () => {
  it("滚到底 → 恢复跟随", () => {
    expect(
      followAfterScroll({
        prev: sample(1000),
        next: sample(1500),
        following: false,
        dragging: false,
      }),
    ).toBe(true);
  });

  it("高度不变时 scrollTop 变小 = 用户往上滚 → 解除跟随", () => {
    expect(
      followAfterScroll({
        prev: sample(1500),
        next: sample(1400),
        following: true,
        dragging: false,
      }),
    ).toBe(false);
  });

  it("内容变高 / 变矮带来的 scrollTop 变化不算用户意图", () => {
    expect(
      followAfterScroll({
        prev: sample(1500, 2000),
        next: sample(1300, 1800),
        following: true,
        dragging: false,
      }),
    ).toBe(true);
  });

  it("拖动（手指 / 滚动条）中往上 → 即便高度在变也解除跟随", () => {
    expect(
      followAfterScroll({
        prev: sample(1500, 2000),
        next: sample(1300, 2100),
        following: true,
        dragging: true,
      }),
    ).toBe(false);
  });

  it("往下但没到底：保持原状", () => {
    expect(
      followAfterScroll({
        prev: sample(800),
        next: sample(900),
        following: false,
        dragging: false,
      }),
    ).toBe(false);
  });
});

describe("阅读锚点", () => {
  const ids = ["a", "b", "c"];
  it("视口首条 + 其顶边相对视口顶边的偏移", () => {
    expect(
      readingAnchorAt({ ids, index: 1, itemOffset: 300, startMargin: 24, scrollTop: 340 }),
    ).toEqual({ messageId: "b", offset: -16 });
  });
  it("越界 → null", () => {
    expect(readingAnchorAt({ ids, index: 3, itemOffset: 0, startMargin: 0, scrollTop: 0 })).toBe(
      null,
    );
  });
});

describe("往前插入（virtua `shift`）", () => {
  it("原首条还在、但不再是首条 → 是往前插入", () => {
    expect(isPrepend("c", ["a", "b", "c", "d"])).toBe(true);
  });
  it("末尾追加 / 首次 / reset 整份替换 → 不是", () => {
    expect(isPrepend("a", ["a", "b"])).toBe(false);
    expect(isPrepend(undefined, ["a"])).toBe(false);
    expect(isPrepend("x", ["a", "b"])).toBe(false);
  });
});

describe("尺寸缓存只在同一份消息上复用", () => {
  const entry: SizeCacheEntry = { ids: ["a", "b"], cache: [[10, 20]] };
  it("条数、首末 id 一致 → 复用", () => {
    expect(sizeCacheMatches(entry, ["a", "b"])).toBe(true);
  });
  it("变了 → 不用", () => {
    expect(sizeCacheMatches(entry, ["a", "b", "c"])).toBe(false);
    expect(sizeCacheMatches(entry, ["x", "b"])).toBe(false);
  });
});

describe("定位到某条消息（跳回原话，SIGLA-2023）", () => {
  const base = { messageId: "m-old", synced: true, hasOlder: true, loadingOlder: false };

  it("已载入 → 滚过去（同步前也行）", () => {
    expect(focusStep({ ...base, ids: ["m-old", "m-2"] })).toBe("scroll");
    expect(focusStep({ ...base, ids: ["m-old"], synced: false })).toBe("scroll");
  });

  it("没载入、还有更早的（含冷归档）→ 往前翻一页；翻页在途 / 未同步 → 等", () => {
    expect(focusStep({ ...base, ids: ["m-2"] })).toBe("loadOlder");
    expect(focusStep({ ...base, ids: ["m-2"], loadingOlder: true })).toBe("wait");
    expect(focusStep({ ...base, ids: ["m-2"], synced: false })).toBe("wait");
  });

  it("翻到头仍没有（已删）→ 放弃", () => {
    expect(focusStep({ ...base, ids: ["m-2"], hasOlder: false })).toBe("drop");
  });
});

describe("置顶跳转请求（SIGLA-2292 修正）", () => {
  it("同一目标再点一次（nonce +1）仍是待消费的新请求：滚走后再点同一条也会跳", () => {
    const first = { id: "m-3", nonce: 1 };
    expect(scrollRequestPending(null, first)).toBe(true);
    // 第一次消费掉之后（滚过去了 / 用户又滚走了）……
    expect(scrollRequestPending(1, first)).toBe(false);
    // ……再点同一条：id 不变、nonce 递增，必须重新待消费。
    const again = { id: "m-3", nonce: 2 };
    expect(scrollRequestPending(1, again)).toBe(true);
  });

  it("null 请求不消费、不滚", () => {
    expect(scrollRequestPending(null, null)).toBe(false);
    expect(scrollRequestPending(3, null)).toBe(false);
  });
});

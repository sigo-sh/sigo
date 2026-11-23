/**
 * outcomeCtxsFeed：`spotAssetCtxs` 全市场帧按 outcome coin 建 map（SIGLA-1360）。
 * rAF 手动桩驱帧（同 `contexts/spot` 的 `spotMarketDataFeeds.test.ts` 策略）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OutcomeCtxFrameEntry } from "./outcomeChannels";
import { createOutcomeCtxsFeed } from "./outcomeCtxsFeed";

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    frameCb = cb;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    frameCb = null;
  };
});

afterEach(() => {
  vi.useRealTimers();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

function makeCtxsSub() {
  let push: ((entries: ReadonlyArray<OutcomeCtxFrameEntry>) => void) | undefined;
  let subscribes = 0;
  const subscribe = (cb: (entries: ReadonlyArray<OutcomeCtxFrameEntry>) => void) => {
    subscribes += 1;
    push = cb;
    return () => {
      push = undefined;
    };
  };
  return {
    subscribe,
    push: (entries: ReadonlyArray<OutcomeCtxFrameEntry>) => push?.(entries),
    get subscribes() {
      return subscribes;
    },
  };
}

function entry(coin: string, markPx: string): OutcomeCtxFrameEntry {
  return { coin, markPx, dayNtlVlm: "1", circulatingSupply: "1" };
}

describe("createOutcomeCtxsFeed", () => {
  it("还没收到过帧时 ctxs 为 undefined（供 hook 判 isMarketDataReady）", () => {
    const src = makeCtxsSub();
    const feed = createOutcomeCtxsFeed(src.subscribe);
    const release = feed.retain();
    expect(feed.store.getState().ctxs).toBeUndefined();
    release();
  });

  it("按 coin 建索引，整帧全量替换；一帧内多条推送坍缩为一次通知", () => {
    const src = makeCtxsSub();
    const feed = createOutcomeCtxsFeed(src.subscribe);
    const r1 = feed.retain();
    const r2 = feed.retain();
    expect(src.subscribes).toBe(1);

    let notifications = 0;
    feed.store.subscribe(() => {
      notifications += 1;
    });

    src.push([entry("#10", "0.4"), entry("#11", "0.6")]);
    src.push([entry("#10", "0.41"), entry("#11", "0.59")]);
    expect(notifications).toBe(0);

    flushFrame();
    expect(notifications).toBe(1);
    const ctxs = feed.store.getState().ctxs;
    expect(ctxs?.get("#10")?.markPx).toBe("0.41");
    expect(ctxs?.get("#11")?.markPx).toBe("0.59");

    // 上一帧独有的 coin 不残留（按 coin 建 map，不按下标对齐）。
    src.push([entry("#10", "0.42")]);
    flushFrame();
    const next = feed.store.getState().ctxs;
    expect(next?.has("#11")).toBe(false);

    r1();
    r2();
  });

  it("末个 release 后保留最后一帧（resetOnRelease: false，同 spot 的 spotAssetCtxs feed）", () => {
    const src = makeCtxsSub();
    const feed = createOutcomeCtxsFeed(src.subscribe);
    const release = feed.retain();
    src.push([entry("#10", "0.4")]);
    flushFrame();
    release();
    expect(feed.store.getState().ctxs?.get("#10")?.markPx).toBe("0.4");
  });
});

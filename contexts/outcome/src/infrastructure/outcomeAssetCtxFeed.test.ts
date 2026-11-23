// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OutcomeAssetCtx } from "../domain/entities/OutcomeTicker";
import { createOutcomeAssetCtxFeed } from "./outcomeAssetCtxFeed";

const snapshot: OutcomeAssetCtx = {
  coin: "#10",
  markPx: "0.7",
  midPx: "0.71",
  prevDayPx: "0.73",
  dayNtlVlm: "61.064",
  dayBaseVlm: "164",
  circulatingSupply: "462",
};

function harness() {
  const callbacks = new Map<string, (ctx: OutcomeAssetCtx) => void>();
  const release = vi.fn();
  const subscribe = vi.fn((coin: string, push: (ctx: OutcomeAssetCtx) => void) => {
    callbacks.set(coin, push);
    return () => release(coin);
  });
  return { feed: createOutcomeAssetCtxFeed(subscribe), callbacks, release, subscribe };
}

afterEach(() => vi.useRealTimers());

describe("Outcome asset ctx feed", () => {
  it("两侧独立、接收层即时、展示合帧，末个 release 清空并拒迟到帧", () => {
    vi.useFakeTimers();
    const { feed, callbacks, release, subscribe } = harness();
    const off = feed.retain("#10", { display: false });
    const offDisplay = feed.retain("#10");
    const other = feed.retain("#11");
    expect(subscribe).toHaveBeenCalledTimes(2);
    callbacks.get("#10")?.(snapshot);
    expect(feed.receivedFor("#10").getState().ticker?.price?.toString()).toBe("0.71");
    expect(feed.storeFor("#10").getState().ticker).toBeUndefined();
    vi.advanceTimersByTime(20);
    expect(feed.storeFor("#10").getState().ticker?.price?.toString()).toBe("0.71");
    expect(feed.storeFor("#11").getState().ticker).toBeUndefined();
    offDisplay();
    callbacks.get("#10")?.({ ...snapshot, markPx: "0.8" });
    expect(feed.receivedFor("#10").getState().ticker?.chancePercent?.toString()).toBe("80");
    expect(release).not.toHaveBeenCalled();
    off();
    expect(release).toHaveBeenCalledWith("#10");
    callbacks.get("#10")?.(snapshot);
    vi.advanceTimersByTime(20);
    expect(feed.receivedFor("#10").getState().ticker).toBeUndefined();
    const again = feed.retain("#10");
    expect(feed.storeFor("#10").getState().ticker).toBeUndefined();
    again();
    other();
  });
});

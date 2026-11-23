import { describe, expect, it, vi } from "vitest";

import { FakeSubscriptionClient } from "../../testing/FakeSubscriptionClient";
import { HlBookGrouping } from "./HlBookGrouping";
import { createHlBookSource } from "./HlBookSource";

interface Snapshot {
  readonly coin: string;
  readonly bids: readonly string[];
}

async function flush(): Promise<void> {
  for (let index = 0; index < 12; index++) await Promise.resolve();
}

describe("createHlBookSource context adapter", () => {
  it("default full l2与金融full l2Book分开，context解码后仍传实际descriptor", async () => {
    const sdk = new FakeSubscriptionClient();
    const realtime = sdk.realtime();
    const source = createHlBookSource<Snapshot>({
      rawSource: realtime.rawBookSource,
      decode: (raw, request) =>
        raw.coin === request.rawCoin
          ? { coin: raw.coin, bids: raw.levels[0].map(({ px }) => px) }
          : undefined,
    });
    const releaseInput = realtime.transport.shared(
      "l2Book:ETH",
      (emit, options) => sdk.client.l2Book({ coin: "ETH" }, emit, options),
      vi.fn(),
    );
    const next = vi.fn();
    const first = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.full() },
      { next, error: vi.fn() },
    );
    const second = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.full() },
      { next: vi.fn(), error: vi.fn() },
    );
    await flush();
    expect(sdk.activeKeys()).toEqual(["l2Book:ETH", "l2:ETH"]);
    sdk.pushRaw("l2", { s: { coin: "ETH", time: 1, levels: [[{ px: "1881", sz: "2" }], []] } });
    expect(next).toHaveBeenCalledWith(
      { coin: "ETH", bids: ["1881"] },
      { mode: "incremental", actualGrouping: HlBookGrouping.full() },
    );
    first();
    await flush();
    expect(sdk.closed).toEqual([]);
    second();
    await flush();
    expect(sdk.activeKeys()).toEqual(["l2Book:ETH"]);
    releaseInput();
  });

  it("不发布context拒绝的payload；慢降级失败和connecting信号传给Module", async () => {
    const sdk = new FakeSubscriptionClient();
    const source = createHlBookSource({
      rawSource: sdk.realtime().rawBookSource,
      decode: () => undefined,
    });
    const next = vi.fn();
    const error = vi.fn();
    const status = vi.fn();
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(5, 2) },
      { next, error, status },
    );
    await flush();
    expect(sdk.rawOpened[0]?.payload).toEqual({ type: "l2", c: "ETH", s: 5, m: 2 });
    sdk.pushRaw("l2", { s: { coin: "ETH", time: 1, levels: [[], []] } });
    expect(next).not.toHaveBeenCalled();
    sdk.failOpen("l2Book", { coin: "ETH" }, new Error("slow refused"));
    sdk.failConfirmed("l2", { c: "ETH", s: 5, m: 2 }, new Error("unsupported"));
    await flush();
    expect(status).toHaveBeenCalledWith({ feed: "connecting" });
    expect(error).toHaveBeenCalledWith(new Error("slow refused"));
    release();
    await flush();
  });
});

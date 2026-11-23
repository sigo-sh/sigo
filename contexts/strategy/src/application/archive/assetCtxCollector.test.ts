import { describe, expect, it, vi } from "vitest";

import { createAssetCtxArchiveWriter } from "../../infrastructure/archive/assetCtxChunks";
import { HlAssetCtxStream } from "../../infrastructure/hyperliquid/hlAssetCtxStream";
import { createSqliteAssetCtxRepository } from "../../infrastructure/sqlite/assetCtxRepository";
import { createCollectorHarness } from "./__fixtures__/collectorHarness";
import { AssetCtxCollector } from "./assetCtxCollector";

const HOUR = Date.UTC(2026, 9, 31, 23);
const NEXT_HOUR = Date.UTC(2026, 10, 1);
const MINUTE_MS = 60_000;

function ctx(markPx: string, premium: string | null = "-0.01") {
  return { openInterest: "123.456", markPx, oraclePx: "100.0", premium, dayNtlVlm: "123456.78" };
}

function frame(markPx: string) {
  return {
    // 主 DEX 依 HL meta 的 BTC / ETH / MATIC / XTEN 顺序。ETH 与 MATIC 在本用例停采。
    ctxs: [
      ["xyz", [ctx("9000.0")]],
      ["", [ctx(markPx), ctx("200.0"), {}, ctx("300.0", null)]],
    ],
  };
}

async function setup() {
  const harness = createCollectorHarness({
    start: HOUR + 57 * MINUTE_MS,
    fake: { listed: ["BTC", "XTEN"] },
  });
  const putIfAbsent = vi.fn(harness.putNewChunk);
  let receive: ((raw: unknown) => void) | undefined;
  const connect = () =>
    new AssetCtxCollector({
      state: createSqliteAssetCtxRepository(harness.storage.sql),
      writer: createAssetCtxArchiveWriter(putIfAbsent),
      now: () => harness.now,
    });
  harness.assetCtx = connect();
  const stream = new HlAssetCtxStream(
    (push) => {
      receive = push;
      return () => undefined;
    },
    (samples) => harness.assetCtx?.record(samples),
  );
  stream.start();
  await harness.tick(harness.now);
  await harness.drainOnce();
  return { harness, push: (raw: unknown) => receive?.(raw), putIfAbsent, connect };
}

describe("assetCtx 分钟行情归档", () => {
  it("按主 DEX 槽位取每分钟最后一帧，缺分钟留空，按币和 UTC 小时创建修订 1", async () => {
    const { harness, push, putIfAbsent } = await setup();
    await harness.bucket.put("revisions.json", {
      v: 1,
      current: 7,
      chunks: { "markets/BTC.json": [7] },
    });
    const weights = harness.state.spendsSince(0);
    const minute57 = NEXT_HOUR - 3 * MINUTE_MS;
    const minute59 = NEXT_HOUR - MINUTE_MS;

    push(frame("100.0"));
    harness.at(minute57 + 59_999);
    push(frame("101.0"));
    harness.at(minute57 + MINUTE_MS);
    push({ ctxs: [["", [ctx("999.0")]]] });
    push(frame("NaN"));
    harness.at(minute59);
    push(frame("102.0"));
    await harness.assetCtx?.flush();
    expect(putIfAbsent).not.toHaveBeenCalled();

    harness.at(NEXT_HOUR);
    push(frame("103.0"));
    await harness.assetCtx?.flush();
    await harness.assetCtx?.flush();

    expect(harness.bucket.keys().filter((key) => key.startsWith("asset-ctx/"))).toEqual([
      "asset-ctx/BTC/2026-10-31T23.json",
      "asset-ctx/XTEN/2026-10-31T23.json",
    ]);
    expect(await harness.bucket.get("asset-ctx/BTC/2026-10-31T23.json")).toEqual({
      v: 1,
      revision: 1,
      coin: "BTC",
      hour: HOUR,
      samples: [
        [minute57, "123.456", "101.0", "100.0", "-0.01", "123456.78"],
        [minute59, "123.456", "102.0", "100.0", "-0.01", "123456.78"],
      ],
    });
    expect(await harness.bucket.get("asset-ctx/XTEN/2026-10-31T23.json")).toMatchObject({
      samples: [
        [minute57, "123.456", "300.0", "100.0", null, "123456.78"],
        [minute59, "123.456", "300.0", "100.0", null, "123456.78"],
      ],
    });
    expect(await harness.bucket.get("revisions.json")).toMatchObject({ current: 7 });
    expect(putIfAbsent).toHaveBeenCalledTimes(2);
    expect(harness.state.spendsSince(0)).toEqual(weights);
  });

  it("R2 部分写入失败后重启，沿用原有样本并重试，已有对象保持原样", async () => {
    const { harness, push, putIfAbsent, connect } = await setup();
    push(frame("100.0"));
    harness.at(NEXT_HOUR);
    const put = putIfAbsent.getMockImplementation()!;
    putIfAbsent.mockImplementation((key, body) =>
      key.includes("/XTEN/") ? Promise.reject(new Error("R2 unavailable")) : put(key, body),
    );

    await expect(harness.assetCtx!.flush()).rejects.toThrow("R2 unavailable");
    const btcKey = "asset-ctx/BTC/2026-10-31T23.json";
    const xtenKey = "asset-ctx/XTEN/2026-10-31T23.json";
    const original = await harness.bucket.get(btcKey);
    expect(original).toMatchObject({ revision: 1 });
    expect(await harness.bucket.get(xtenKey)).toBeNull();

    harness.assetCtx = connect();
    putIfAbsent.mockImplementation(put);
    await harness.assetCtx.flush();
    expect(await harness.bucket.get(btcKey)).toEqual(original);
    expect(await harness.bucket.get(xtenKey)).toMatchObject({ revision: 1 });
    expect(await harness.bucket.get("revisions.json")).toBeNull();
  });

  it("帧长度错位通过现有采集任务刷新 meta，权重入同一本账", async () => {
    const { harness, push } = await setup();
    const before = harness.fake.requests.filter(({ type }) => type === "meta").length;
    harness.fake.listed.add("ETH");
    const minute58 = NEXT_HOUR - 2 * MINUTE_MS;
    harness.at(minute58);
    push({ ctxs: [["", [ctx("999.0")]]] });
    harness.assetCtx!.requestUniverse(harness.state);
    await harness.drainOnce();
    expect(harness.fake.requests.filter(({ type }) => type === "meta")).toHaveLength(before + 1);
    expect(harness.state.spendsSince(minute58 - 1)[0]).toEqual({
      source: "collection",
      at: minute58,
      weight: 20,
    });

    push(frame("100.0"));
    harness.at(NEXT_HOUR);
    await harness.assetCtx!.flush();
    expect(await harness.bucket.get("asset-ctx/ETH/2026-10-31T23.json")).toMatchObject({
      samples: [[minute58, "123.456", "200.0", "100.0", "-0.01", "123456.78"]],
    });
  });
});

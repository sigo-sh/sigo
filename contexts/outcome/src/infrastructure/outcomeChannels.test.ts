import { SubscriptionClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { OutcomeTicker } from "../domain/entities/OutcomeTicker";
import {
  outcomeAssetCtxChannel,
  outcomeCtxsChannel,
  spotStateChannel,
  tradesChannel,
} from "./outcomeChannels";

describe("outcomeAssetCtxChannel.decode", () => {
  it("真实已安装 SDK 订 activeAssetCtx，但接 activeSpotAssetCtx 事件", async () => {
    const fake = new FakeSubscriptionClient();
    const client = new SubscriptionClient(fake.client.config_);
    const emit = vi.fn();
    const subscription = await outcomeAssetCtxChannel.open(client, "#10", emit, {
      onError: vi.fn(),
    });
    const snapshot = { coin: "#10", ctx: { markPx: "0.7" } };
    fake.push("activeSpotAssetCtx", { coin: "#10" }, snapshot);
    expect(emit).toHaveBeenCalledWith(snapshot);
    expect(fake.rawOpened).toEqual([
      { channel: "activeSpotAssetCtx", payload: { type: "activeAssetCtx", coin: "#10" } },
    ]);
    await subscription.unsubscribe();
  });
  it("只接当前 raw coin 的 activeSpotAssetCtx，保持 decimal 字符串与 null", () => {
    const raw = {
      coin: "#10",
      ctx: {
        markPx: "0.5",
        midPx: null,
        prevDayPx: "0.0",
        dayNtlVlm: "61.064",
        dayBaseVlm: "164",
        circulatingSupply: "462",
      },
    };
    expect(outcomeAssetCtxChannel.decode(raw, "#10")).toEqual({ coin: "#10", ...raw.ctx });
    expect(outcomeAssetCtxChannel.decode(raw, "#11")).toBeUndefined();
    for (const invalid of [null, {}, { coin: "#10" }, { coin: "#10", ctx: null }]) {
      expect(outcomeAssetCtxChannel.decode(invalid, "#10")).toBeUndefined();
    }
    expect(outcomeAssetCtxChannel.decode({ coin: "#10", ctx: { markPx: 0.5 } }, "#10")).toEqual({
      coin: "#10",
      markPx: "",
      midPx: null,
      prevDayPx: null,
      dayNtlVlm: null,
      dayBaseVlm: null,
      circulatingSupply: null,
    });
  });
  it("非空非法 mid 不能被当作缺失并回退到有效 mark", () => {
    const decoded = outcomeAssetCtxChannel.decode(
      { coin: "#10", ctx: { markPx: "0.7", midPx: 0 } },
      "#10",
    );
    expect(decoded).toBeDefined();
    expect(decoded && new OutcomeTicker(decoded).price).toBeNull();
  });
});

describe("spotStateChannel.decode", () => {
  it("把真实 outcome WS balance coin 与 entryNtl 归一化为领域字段", () => {
    expect(
      spotStateChannel.decode(
        {
          spotState: {
            balances: [{ coin: "+144330", total: "20", hold: "2", entryNtl: "8" }],
          },
        },
        "0x0000000000000000000000000000000000000000",
      ),
    ).toEqual([{ coin: "+144330", token: 144330, total: "20", hold: "2", entryNotional: "8" }]);
  });
});

describe("outcomeCtxsChannel.decode", () => {
  it("只留 outcome coin（`#n`），混着普通 spot coin 的全市场帧也只取前者（SIGLA-1360）", () => {
    const raw = [
      { coin: "#10", markPx: "0.4", dayNtlVlm: "100", circulatingSupply: "1000" },
      { coin: "@1", markPx: "5", dayNtlVlm: "9", circulatingSupply: "9" },
      { coin: "#11", markPx: "0.6", dayNtlVlm: "50", circulatingSupply: "1000" },
    ];
    expect(outcomeCtxsChannel.decode(raw)).toEqual([
      { coin: "#10", markPx: "0.4", dayNtlVlm: "100", circulatingSupply: "1000" },
      { coin: "#11", markPx: "0.6", dayNtlVlm: "50", circulatingSupply: "1000" },
    ]);
  });

  it("形状不符的整条帧 / 单条字段缺失都跳过，不是 undefined 级联报错", () => {
    expect(outcomeCtxsChannel.decode({ notAnArray: true })).toBeUndefined();
    expect(
      outcomeCtxsChannel.decode([
        { coin: "#10", markPx: "0.4", dayNtlVlm: "100", circulatingSupply: "1000" },
        null,
        { coin: "#11", markPx: "0.6" },
        { coin: "#12", markPx: 0.6, dayNtlVlm: "50", circulatingSupply: "1000" },
      ]),
    ).toEqual([{ coin: "#10", markPx: "0.4", dayNtlVlm: "100", circulatingSupply: "1000" }]);
  });
});

describe("tradesChannel.decode", () => {
  it("按 coin 过滤并逐行保留 transaction hash", () => {
    const raw = [
      { coin: "#100", px: "0.4", sz: "1", side: "B", hash: "0xshared", time: 1 },
      { coin: "#100", px: "0.6", sz: "2", side: "A", hash: "0xshared", time: 2 },
      { coin: "#200", px: "0.7", sz: "3", side: "A", hash: "0xother", time: 3 },
    ];

    expect(tradesChannel.decode(raw, "#100")).toEqual([
      { coin: "#100", px: "0.4", sz: "1", side: "buy", hash: "0xshared", time: 1 },
      { coin: "#100", px: "0.6", sz: "2", side: "sell", hash: "0xshared", time: 2 },
    ]);
  });
});

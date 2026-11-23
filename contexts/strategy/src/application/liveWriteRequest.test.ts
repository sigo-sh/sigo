import { describe, expect, it } from "vitest";

import type { LiveWriteRequest } from "../domain/live/write";
import { LiveWriteRequestSchema } from "./requests";

// 实盘写请求的形状校验（SIGLA-2041）：strategy 与 Bot 各自发版，Bot 的 RPC 入口收到请求先按它校验，对不上回 denied、不抛。

const base: LiveWriteRequest = {
  deploymentId: "00000000-0000-4000-8000-000000000001",
  key: { barOpenTime: 1_700_000_000_000, seq: 0 },
  override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
  action: {
    kind: "order",
    coin: "ETH",
    side: "buy",
    size: "0.5",
    type: "ioc",
    limitPx: null,
    reduceOnly: false,
  },
};

describe("LiveWriteRequestSchema", () => {
  it.each<[string, LiveWriteRequest["action"]]>([
    ["下单", base.action],
    [
      "仓位级止盈止损",
      { kind: "position_tpsl", coin: "ETH", tpTriggerPx: "110", slTriggerPx: null },
    ],
    ["追踪止损", { kind: "trailing_stop", coin: "ETH", retracementPx: "2", activationPx: "105" }],
    ["撤单", { kind: "cancel", coin: "ETH", oids: [1, 2] }],
    ["调杠杆", { kind: "set_leverage", coin: "ETH", leverage: 3, isolated: true }],
  ])("%s：原样通过", (_, action) => {
    const request = { ...base, action, key: { ...base.key, source: "sync" as const } };
    expect(LiveWriteRequestSchema.parse(request)).toEqual(request);
  });

  it.each<[string, unknown]>([
    ["不认识的动作", { ...base, action: { kind: "twap", coin: "ETH" } }],
    ["数量不是十进制串", { ...base, action: { ...base.action, size: "1e3" } }],
    ["撤单没有单号", { ...base, action: { kind: "cancel", coin: "ETH", oids: [] } }],
    ["键的命名空间不认识", { ...base, key: { ...base.key, source: "manual" } }],
    ["部署 id 不是 UUID", { ...base, deploymentId: "dep-1" }],
    ["多出字段", { ...base, extra: true }],
  ])("%s：不通过", (_, request) => {
    expect(LiveWriteRequestSchema.safeParse(request).success).toBe(false);
  });

  it("接受突破反手和对账撤单的加法字段", () => {
    const reversal = {
      ...base,
      action: { ...base.action, triggerPx: "112", reversalSize: "0.25" },
    };
    const cancel = {
      ...base,
      key: { ...base.key, source: "breakout_replace" },
      action: { kind: "cancel", coin: "ETH", oids: [5] },
    };
    expect(LiveWriteRequestSchema.parse(reversal)).toEqual(reversal);
    expect(LiveWriteRequestSchema.parse(cancel)).toEqual(cancel);
  });
});

import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

function openOrder(oid: number, coin: string) {
  return {
    oid,
    coin,
    side: "B",
    limitPx: "1",
    sz: "1",
    origSz: "1",
    timestamp: 1,
    orderType: "Limit",
    reduceOnly: false,
    triggerCondition: "N/A",
    triggerPx: "0",
    tif: "Gtc",
    isPositionTpsl: false,
  };
}

describe("PerpsInfoRepository.getOpenOrders", () => {
  it("frontendOpenOrders 混合快照只发布 perp 挂单，HIP-3 coin 与主 DEX 同名 coin 不串", async () => {
    const frontendOpenOrders = vi
      .fn()
      .mockResolvedValue([
        openOrder(1, "ETH"),
        openOrder(2, "@1035"),
        openOrder(3, "PURR/USDC"),
        openOrder(4, "xyz:ETH"),
      ]);
    const repository = new PerpsInfoRepository({ frontendOpenOrders } as unknown as InfoClient);

    await expect(repository.getOpenOrders("0xabc" as never)).resolves.toEqual([
      expect.objectContaining({ oid: 1, coin: "ETH" }),
      expect.objectContaining({ oid: 4, coin: "xyz:ETH" }),
    ]);
  });

  it("带 dex: ALL_DEXS 请求（省略默认只回第一个 perp DEX，看不到 HIP-3 挂单，SIGLA-1290）", async () => {
    const frontendOpenOrders = vi.fn().mockResolvedValue([]);
    const repository = new PerpsInfoRepository({ frontendOpenOrders } as unknown as InfoClient);

    await repository.getOpenOrders("0xabc" as never);

    expect(frontendOpenOrders).toHaveBeenCalledWith({ user: "0xabc", dex: "ALL_DEXS" });
  });

  it("保留父单 attached TP/SL children，且不会展开成顶层挂单", async () => {
    const parent = {
      ...openOrder(1, "ETH"),
      children: [
        {
          ...openOrder(11, "ETH"),
          orderType: "Take Profit Market",
          triggerCondition: "Price above 2000",
          triggerPx: "2000",
          limitPx: "1800",
          sz: "0.01",
        },
        {
          ...openOrder(12, "ETH"),
          orderType: "Stop Limit",
          triggerCondition: "Price below 1600",
          triggerPx: "1600",
          limitPx: "1595",
          sz: "0.01",
        },
      ],
    };
    const frontendOpenOrders = vi.fn().mockResolvedValue([parent]);
    const repository = new PerpsInfoRepository({ frontendOpenOrders } as unknown as InfoClient);

    const result = await repository.getOpenOrders("0xabc" as never);

    expect(result).toHaveLength(1);
    expect(result[0]?.attachedTpslLegs).toEqual([
      {
        orderType: "Take Profit Market",
        triggerCondition: "Price above 2000",
        triggerPx: "2000",
        limitPx: "1800",
        sz: "0.01",
      },
      {
        orderType: "Stop Limit",
        triggerCondition: "Price below 1600",
        triggerPx: "1600",
        limitPx: "1595",
        sz: "0.01",
      },
    ]);
  });

  it.each([{ children: undefined }, { children: [] }])(
    "children 缺失或为空时兼容旧响应: $children",
    async ({ children }) => {
      const frontendOpenOrders = vi.fn().mockResolvedValue([{ ...openOrder(1, "ETH"), children }]);
      const repository = new PerpsInfoRepository({ frontendOpenOrders } as unknown as InfoClient);

      await expect(repository.getOpenOrders("0xabc" as never)).resolves.toEqual([
        expect.objectContaining({ attachedTpslLegs: [] }),
      ]);
    },
  );

  it("单个 child 只保留一条 attached leg", async () => {
    const frontendOpenOrders = vi.fn().mockResolvedValue([
      {
        ...openOrder(1, "ETH"),
        children: [
          {
            ...openOrder(11, "ETH"),
            orderType: "Stop Market",
            triggerCondition: "Price below 1600",
            triggerPx: "1600",
            limitPx: "1440",
            sz: "0.01",
          },
        ],
      },
    ]);
    const repository = new PerpsInfoRepository({ frontendOpenOrders } as unknown as InfoClient);

    const result = await repository.getOpenOrders("0xabc" as never);

    expect(result[0]?.attachedTpslLegs).toHaveLength(1);
    expect(result[0]?.attachedTpslLegs?.[0]).toMatchObject({ orderType: "Stop Market" });
  });
});

import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { accountSummaryFromAccountState } from "../domain/entities/AccountSummary";
import {
  mapAccountPosition,
  mapAccountState,
  mapOpenOrder,
  mapTwapActive,
  mapTwapHistoryEntry,
  type SdkClearinghouseState,
  type SdkOpenOrder,
  type SdkTwapHistoryEntry,
  type SdkTwapState,
} from "./accountMappers";

type SdkAssetPosition = SdkClearinghouseState["assetPositions"][number];

const ADDR = asAddress("0x" + "1".repeat(40));

function rawAssetPosition(overrides: Partial<SdkAssetPosition["position"]> = {}): SdkAssetPosition {
  return {
    position: {
      coin: "BTC",
      szi: "0.412",
      entryPx: "99120",
      leverage: { value: 20, type: "cross" },
      liquidationPx: "95180.4",
      unrealizedPnl: "1367.22",
      marginUsed: "2043.70",
      cumFunding: { allTime: "1.20", sinceOpen: "0.86", sinceChange: "0.10" },
      ...overrides,
    },
  };
}

describe("mapAccountPosition — HL 权威字段提取", () => {
  it("提取 marginUsed", () => {
    const dto = mapAccountPosition(rawAssetPosition());
    expect(dto.marginUsed).toBe("2043.70");
  });

  it("提取 cumFunding 三窗口（allTime / sinceOpen / sinceChange）", () => {
    const dto = mapAccountPosition(rawAssetPosition());
    expect(dto.cumFunding).toEqual({ allTime: "1.20", sinceOpen: "0.86", sinceChange: "0.10" });
  });

  it("容忍 marginUsed / cumFunding 缺失 → 字段省略", () => {
    const dto = mapAccountPosition({
      position: {
        coin: "ETH",
        szi: "-1",
        entryPx: "2311",
        leverage: { value: 10, type: "isolated" },
      },
    });
    expect(dto.marginUsed).toBeUndefined();
    expect(dto.cumFunding).toBeUndefined();
  });

  it("提取 isolated 的 leverage.rawUsd（预估强平价的现金腿起点，ADR-0101）", () => {
    const dto = mapAccountPosition(
      rawAssetPosition({ leverage: { value: 10, type: "isolated", rawUsd: "197.4" } }),
    );
    expect(dto.rawUsd).toBe("197.4");
  });

  it("cross 仓无 rawUsd → 字段省略（不臆造 0）", () => {
    expect(mapAccountPosition(rawAssetPosition()).rawUsd).toBeUndefined();
  });
});

describe("mapAccountState — marginSummary / 健康字段提取", () => {
  function rawState(
    overrides: Partial<SdkClearinghouseState> = {},
    marginOverrides: Partial<SdkClearinghouseState["marginSummary"]> = {},
  ): SdkClearinghouseState {
    return {
      marginSummary: {
        accountValue: "5000",
        totalMarginUsed: "1234.56",
        totalNtlPos: "3000",
        ...marginOverrides,
      },
      crossMarginSummary: { accountValue: "4987.5" },
      crossMaintenanceMarginUsed: "12.5",
      withdrawable: "3765.44",
      assetPositions: [],
      ...overrides,
    };
  }

  it("映射 crossMarginSummary / crossMaintenanceMarginUsed / totalNtlPos", () => {
    const dto = mapAccountState(ADDR, rawState());
    expect(dto.crossAccountValue).toBe("4987.5");
    expect(dto.maintenanceMarginUsed).toBe("12.5");
    expect(dto.totalNotional).toBe("3000");
  });

  it("容忍 Cross 摘要 / crossMaintenanceMarginUsed / totalNtlPos 缺失 → 字段省略", () => {
    const state = rawState();
    const {
      crossMarginSummary: _crossMarginSummary,
      crossMaintenanceMarginUsed: _crossMaintenanceMarginUsed,
      marginSummary,
      ...rest
    } = state;
    const { totalNtlPos: _totalNtlPos, ...marginSummaryWithoutTotal } = marginSummary;
    const dto = mapAccountState(ADDR, { ...rest, marginSummary: marginSummaryWithoutTotal });
    expect(dto.crossAccountValue).toBeUndefined();
    expect(dto.maintenanceMarginUsed).toBeUndefined();
    expect(dto.totalNotional).toBeUndefined();
  });

  it("按 balances 里 USDC 的 token id 摘 tokenToAvailableAfterMaintenance（ADR-0101）", () => {
    const dto = mapAccountState(ADDR, rawState(), {
      balances: [
        { coin: "PURR", total: "10", token: 1 },
        { coin: "USDC", total: "930.05", hold: "49.94", token: 0 },
      ],
      tokenToAvailableAfterMaintenance: [
        [1, "10"],
        [0, "880.11"],
      ],
    });
    expect(dto.spotUsdcTotal).toBe("930.05");
    expect(dto.spotUsdcHold).toBe("49.94");
    // 刻意取一个**推不出来**的值：它是服务端算的，不等于 spotUsdcTotal − maintenanceMarginUsed
    // （930.05 − 12.5 = 917.55 ≠ 880.11）——有借贷 / portfolio margin 时两者本就不等。
    expect(dto.availableAfterMaintenance).toBe("880.11");
  });

  it("保留 spot USDC hold，供提现读模型派生权威可用额", () => {
    const dto = mapAccountState(ADDR, rawState(), {
      balances: [{ coin: "USDC", total: "789.43979119", hold: "425.61824", token: 0 }],
    });

    expect(dto.spotUsdcTotal).toBe("789.43979119");
    expect(dto.spotUsdcHold).toBe("425.61824");
  });

  it.each([
    ["1.211136", "10066.38445039"],
    ["0", "10067.59558639"],
  ])("spotHold %s 优先于 hold，修正 Vault 与 unified 提现可用额", (spotHold, available) => {
    const dto = mapAccountState(ADDR, rawState(), {
      balances: [{ coin: "USDC", total: "10067.59558639", hold: "100", spotHold, token: 0 }],
    });
    const summary = accountSummaryFromAccountState(dto);

    expect(dto.spotUsdcHold).toBe(spotHold);
    expect(summary.maxTransferableToVaultForMode(true)?.toFixed()).toBe(available);
    expect(summary.maxWithdrawableForMode(true).toFixed()).toBe(available);
  });

  it("USDC 余额行缺失（portfolio margin 下余额 0）仍按 token id 0 取到可用额", () => {
    const dto = mapAccountState(ADDR, rawState(), {
      balances: [{ coin: "PURR", total: "10", token: 1 }],
      tokenToAvailableAfterMaintenance: [[0, "880.11"]],
    });
    expect(dto.spotUsdcTotal).toBeUndefined();
    expect(dto.availableAfterMaintenance).toBe("880.11");
  });

  it("分离账户（响应无 tokenToAvailableAfterMaintenance）→ 字段省略，估算侧回退旧口径", () => {
    const dto = mapAccountState(ADDR, rawState(), {
      balances: [{ coin: "USDC", total: "930.05", token: 0 }],
    });
    expect(dto.availableAfterMaintenance).toBeUndefined();
  });
});

describe("mapOpenOrder — frontendOpenOrders 富 shape → OpenOrder DTO", () => {
  function rawOpenOrder(overrides: Partial<SdkOpenOrder> = {}): SdkOpenOrder {
    return {
      oid: 555,
      coin: "ETH",
      side: "A",
      limitPx: "2000",
      sz: "0.1",
      origSz: "0.1",
      timestamp: 1_700_000_000_000,
      reduceOnly: false,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPx: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      ...overrides,
    };
  }

  it("side B/A → buy/sell", () => {
    expect(mapOpenOrder(rawOpenOrder({ side: "B" })).side).toBe("buy");
    expect(mapOpenOrder(rawOpenOrder({ side: "A" })).side).toBe("sell");
  });

  it("透传 orderType / triggerCondition / triggerPx（不再降级丢弃）", () => {
    const dto = mapOpenOrder(
      rawOpenOrder({
        orderType: "Stop Market",
        triggerCondition: "Price above 2100",
        triggerPx: "2100",
      }),
    );
    expect(dto.orderType).toBe("Stop Market");
    expect(dto.triggerCondition).toBe("Price above 2100");
    expect(dto.triggerPx).toBe("2100");
  });

  it("透传 tif / isPositionTpsl（图表拖线改单需保留原订单语义）", () => {
    const dto = mapOpenOrder(rawOpenOrder({ tif: "Alo", isPositionTpsl: true }));

    expect(dto.tif).toBe("Alo");
    expect(dto.isPositionTpsl).toBe(true);
  });

  it("reduceOnly 缺失 → false", () => {
    const { reduceOnly, ...rest } = rawOpenOrder();
    void reduceOnly;
    expect(mapOpenOrder(rest as SdkOpenOrder).reduceOnly).toBe(false);
  });
});

// TWAP 触发价 / 止价与 waitingForTrigger / stopped 两态（SIGLA-834）：官方 info-endpoint 文档未列出，
// 证据是 testnet `twapHistory` wire 实测，见 docs/spikes/hl-twap-trigger/FINDINGS.md。
describe("mapTwapHistoryEntry — TWAP 触发价 / 止价与全部状态", () => {
  const STATE: SdkTwapState = {
    coin: "ETH",
    side: "B",
    sz: "0.05",
    executedSz: "0.0",
    executedNtl: "0.0",
    minutes: 5,
    randomize: false,
    reduceOnly: false,
    timestamp: 1_787_672_845_325,
    trigger: { px: "2473.6", above: false },
    stopPx: "2473.7",
  };

  function entry(status: string, state: Partial<SdkTwapState> = {}): SdkTwapHistoryEntry {
    return {
      time: 1_787_672_845,
      state: { ...STATE, ...state },
      status: { status } as SdkTwapHistoryEntry["status"],
      twapId: 17_347,
    };
  }

  it("带触发价的母单：发布 triggerPx / stopPx，waitingForTrigger 原样保留", () => {
    const mapped = mapTwapHistoryEntry(entry("waitingForTrigger"));

    expect(mapped.status).toBe("waitingForTrigger");
    expect(mapped.state.triggerPx).toBe("2473.6");
    expect(mapped.state.stopPx).toBe("2473.7");
  });

  it("触发后 HL 把 trigger 置 null、stopPx 保留（stopped 行实测形状）", () => {
    const mapped = mapTwapHistoryEntry(entry("stopped", { trigger: null }));

    expect(mapped.status).toBe("stopped");
    expect(mapped.state.triggerPx).toBeUndefined();
    expect(mapped.state.stopPx).toBe("2473.7");
  });

  it("普通 TWAP：trigger / stopPx 为 null 时两者都不发布", () => {
    const mapped = mapTwapHistoryEntry(entry("finished", { trigger: null, stopPx: null }));

    expect(mapped.state.triggerPx).toBeUndefined();
    expect(mapped.state.stopPx).toBeUndefined();
  });

  it("wire 上出现未枚举的状态值时收敛为 unknown，不把越界字符串漏进领域类型", () => {
    expect(mapTwapHistoryEntry(entry("somethingNew")).status).toBe("unknown");
  });

  it("twapStates 订阅项同样带触发价 / 止价", () => {
    const mapped = mapTwapActive([17_347, STATE]);

    expect(mapped.state.triggerPx).toBe("2473.6");
    expect(mapped.state.stopPx).toBe("2473.7");
  });
});

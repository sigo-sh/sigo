import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { AccountPosition, AccountState } from "./AccountDto";
import {
  AccountSummary,
  accountSummaryFromAccountState,
  type AccountSummaryFields,
} from "./AccountSummary";
import { Position } from "./Position";

const ADDR = asAddress("0x" + "1".repeat(40));

function makePosition(
  coin: string,
  signedSize: string,
  marginMode: "cross" | "isolated" = "cross",
) {
  return new Position({
    coin,
    signedSize,
    entryPrice: "2000",
    leverage: 10,
    marginMode,
    liquidationPrice: "1500",
  });
}

function makeSummary(overrides: Partial<AccountSummaryFields> = {}): AccountSummary {
  return new AccountSummary({
    address: ADDR,
    accountValue: "1000",
    totalMarginUsed: "300",
    withdrawable: "700",
    positions: [],
    ...overrides,
  });
}

describe("AccountSummary — 构造 & 字段", () => {
  it("字段保真 + 金融值 BigNumber 化", () => {
    const s = makeSummary({ accountValue: "1234.56", totalMarginUsed: "200" });
    expect(s.address).toBe(ADDR);
    expect(s.accountValue).toBeInstanceOf(BigNumber);
    expect(s.accountValue.toFixed()).toBe("1234.56");
    expect(s.totalMarginUsed.toFixed()).toBe("200");
    expect(s.withdrawable.toFixed()).toBe("700");
    expect(s.positions).toEqual([]);
  });

  it("空串 / null 字段安全归 0", () => {
    const s = makeSummary({ accountValue: "", totalMarginUsed: null, withdrawable: undefined });
    expect(s.accountValue.toFixed()).toBe("0");
    expect(s.totalMarginUsed.toFixed()).toBe("0");
    expect(s.withdrawable.toFixed()).toBe("0");
  });
});

describe("AccountSummary — freeMargin", () => {
  it("accountValue - totalMarginUsed", () => {
    const s = makeSummary({ accountValue: "1000", totalMarginUsed: "300" });
    expect(s.freeMargin.toFixed()).toBe("700");
  });

  it("保留负数（保证金透支信号）", () => {
    const s = makeSummary({ accountValue: "100", totalMarginUsed: "200" });
    expect(s.freeMargin.toFixed()).toBe("-100");
  });
});

describe("AccountSummary — unified（spot 维度）", () => {
  it("availableToTrade = spotUsdcTotal - totalMarginUsed（HL Available to Trade 口径，不减 hold/PnL）", () => {
    // 2026-06 testnet 实测对账：spot 967.057048 − marginUsed 9.34696 = 957.710088 ≈ HL 957.71
    const s = makeSummary({
      accountValue: "18.44804",
      totalMarginUsed: "9.34696",
      spotUsdcTotal: "967.057048",
      totalUnrealizedPnl: "-0.246",
    });
    expect(s.availableToTrade.toFixed()).toBe("957.710088");
  });

  it("spot USDC 已含未实现盈亏时，不重复计入 equity 与 margin usage", () => {
    const s = makeSummary({
      accountValue: "51.59954",
      totalMarginUsed: "51.59954",
      spotUsdcTotal: "579.75822319",
      totalUnrealizedPnl: "8.083473",
    });

    expect(s.equity.toFixed()).toBe("579.75822319");
    expect(s.marginUsageRatio.toFixed()).toBe("0.08900182513338780746");
  });

  it.each(["8.083473", "-8.083473"])(
    "spot USDC 存在时，未实现盈亏 %s 不改变 equity",
    (totalUnrealizedPnl) => {
      const s = makeSummary({ spotUsdcTotal: "579.75822319", totalUnrealizedPnl });

      expect(s.equity.toFixed()).toBe("579.75822319");
    },
  );

  it("未取 spot（spotUsdcTotal 缺省）→ 回退 perp 口径", () => {
    const s = makeSummary({ accountValue: "1000", totalMarginUsed: "300" });
    expect(s.spotUsdcTotal).toBeNull();
    expect(s.availableToTrade.toFixed()).toBe("700"); // = freeMargin
    expect(s.equity.toFixed()).toBe("1000"); // = accountValue
  });

  it("spotUsdcTotal 显式 null → 回退 perp 口径", () => {
    const s = makeSummary({ accountValue: "1000", totalMarginUsed: "300", spotUsdcTotal: null });
    expect(s.availableToTrade.toFixed()).toBe("700");
  });

  it("maxWithdrawableUsdc = withdrawable + spotUsdcTotal（分离账户可提总额）", () => {
    const s = makeSummary({ withdrawable: "700", spotUsdcTotal: "967.057048" });
    expect(s.maxWithdrawableUsdc.toFixed()).toBe("1667.057048");
  });

  it("maxWithdrawableUsdc：未取 spot → 回退纯 perp withdrawable", () => {
    const s = makeSummary({ withdrawable: "700" });
    expect(s.maxWithdrawableUsdc.toFixed()).toBe("700");
  });

  it("maxWithdrawableForMode(false=分离) = maxWithdrawableUsdc（perp+spot）", () => {
    const s = makeSummary({ withdrawable: "700", spotUsdcTotal: "967.057048" });
    expect(s.maxWithdrawableForMode(false).toFixed()).toBe("1667.057048");
  });

  it("maxWithdrawableForMode(true=unified) = availableToTrade（spot−保证金，不计 perp withdrawable）", () => {
    // hold 缺失时保留既有 fallback：spotUsdcTotal − totalMarginUsed。
    const s = makeSummary({
      withdrawable: "700",
      spotUsdcTotal: "967.057048",
      totalMarginUsed: "9.34696",
    });
    expect(s.maxWithdrawableForMode(true).toFixed()).toBe("957.710088");
  });

  it("unified 提现上限 = spot USDC total - hold，与 availableToTrade 分离", () => {
    const s = makeSummary({
      withdrawable: "999",
      spotUsdcTotal: "789.43979119",
      spotUsdcHold: "425.61824",
      totalMarginUsed: "417.53824",
    });

    expect(s.availableToTrade.toFixed()).toBe("371.90155119");
    expect(s.maxWithdrawableForMode(true).toFixed()).toBe("363.82155119");
  });

  it("原始工作样例：582.73227219 - 54.597241 = 528.13503119", () => {
    const s = makeSummary({
      spotUsdcTotal: "582.73227219",
      spotUsdcHold: "54.597241",
      totalMarginUsed: "0",
    });

    expect(s.maxWithdrawableForMode(true).toFixed()).toBe("528.13503119");
  });

  it("maxWithdrawableForMode(true=unified)：availableToTrade 为负 → clamp 0", () => {
    const s = makeSummary({ spotUsdcTotal: "10", spotUsdcHold: "50", totalMarginUsed: "2" });
    expect(s.maxWithdrawableForMode(true).toFixed()).toBe("0");
  });
});

describe("AccountSummary — vault 可转入额", () => {
  it("unified 扣 spot hold，分离账户只取 perp withdrawable，交易可用额不变", () => {
    const summary = makeSummary({
      withdrawable: "700",
      spotUsdcTotal: "10067.59558639",
      spotUsdcHold: "1.211136",
      totalMarginUsed: "0",
    });

    expect(summary.maxTransferableToVaultForMode(true)?.toFixed()).toBe("10066.38445039");
    expect(summary.maxTransferableToVaultForMode(false)?.toFixed()).toBe("700");
    expect(summary.availableToTrade.toFixed()).toBe("10067.59558639");
  });

  it("unified 缺 total / hold 保留未知值，已知占用超过总额时 clamp 0", () => {
    expect(makeSummary({ spotUsdcTotal: "10" }).maxTransferableToVaultForMode(true)).toBeNull();
    expect(makeSummary({ spotUsdcHold: "2" }).maxTransferableToVaultForMode(true)).toBeNull();
    expect(
      makeSummary({ spotUsdcTotal: "10", spotUsdcHold: "12" })
        .maxTransferableToVaultForMode(true)
        ?.toFixed(),
    ).toBe("0");
    expect(makeSummary().maxTransferableToVaultForMode(false)?.toFixed()).toBe("700");
  });
});

describe("AccountSummary — marginUsageRatio", () => {
  it("perp 口径：totalMarginUsed / accountValue", () => {
    const s = makeSummary({ accountValue: "1000", totalMarginUsed: "300" });
    expect(s.marginUsageRatio.toFixed()).toBe("0.3");
  });

  it("unified 口径：除以 equity(spotUsdcTotal)", () => {
    const s = makeSummary({
      totalMarginUsed: "200",
      spotUsdcTotal: "1000",
      totalUnrealizedPnl: "0",
    });
    expect(s.marginUsageRatio.toFixed()).toBe("0.2");
  });

  it("equity<=0 → guard 返回 0（不产生 Infinity/NaN）", () => {
    const zero = makeSummary({
      spotUsdcTotal: "0",
      totalUnrealizedPnl: "0",
      totalMarginUsed: "50",
    });
    expect(zero.equity.toFixed()).toBe("0");
    expect(zero.marginUsageRatio.toFixed()).toBe("0");

    const negative = makeSummary({
      spotUsdcTotal: "-50",
      totalUnrealizedPnl: "-150",
      totalMarginUsed: "50",
    });
    expect(negative.equity.isNegative()).toBe(true);
    expect(negative.marginUsageRatio.toFixed()).toBe("0");
  });
});

describe("AccountSummary — maintenanceMarginUsed / totalNotional / accountLeverage", () => {
  it("字段保真 + BigNumber 化", () => {
    const s = makeSummary({ maintenanceMarginUsed: "12.5", totalNotional: "3000" });
    expect(s.maintenanceMarginUsed).toBeInstanceOf(BigNumber);
    expect(s.maintenanceMarginUsed.toFixed()).toBe("12.5");
    expect(s.totalNotional.toFixed()).toBe("3000");
  });

  it("缺省 / 空串 → 安全归 0", () => {
    expect(makeSummary().maintenanceMarginUsed.toFixed()).toBe("0");
    expect(makeSummary().totalNotional.toFixed()).toBe("0");
    const s = makeSummary({ maintenanceMarginUsed: "", totalNotional: null });
    expect(s.maintenanceMarginUsed.toFixed()).toBe("0");
    expect(s.totalNotional.toFixed()).toBe("0");
  });

  it("crossAccountValue 透传为 BigNumber，缺省保持 null", () => {
    const s = makeSummary({ crossAccountValue: "545.02" });
    expect(s.crossAccountValue).toBeInstanceOf(BigNumber);
    expect(s.crossAccountValue?.toFixed()).toBe("545.02");
    expect(makeSummary().crossAccountValue).toBeNull();
  });

  it("accountLeverage = totalNotional / equity（unified：spotUsdcTotal）", () => {
    const s = makeSummary({
      totalNotional: "2000",
      spotUsdcTotal: "1000",
      totalUnrealizedPnl: "0",
    });
    expect(s.accountLeverage.toFixed()).toBe("2");
  });

  it("accountLeverage 回退 perp accountValue（未取 spot，equity=accountValue）", () => {
    const s = makeSummary({ totalNotional: "2000", accountValue: "1000" });
    expect(s.spotUsdcTotal).toBeNull();
    expect(s.accountLeverage.toFixed()).toBe("2");
  });

  it("equity<=0 → guard 返回 0（不产生 Infinity/NaN）", () => {
    const zero = makeSummary({
      totalNotional: "2000",
      spotUsdcTotal: "0",
      totalUnrealizedPnl: "0",
    });
    expect(zero.accountLeverage.toFixed()).toBe("0");
    const neg = makeSummary({
      totalNotional: "2000",
      spotUsdcTotal: "-50",
      totalUnrealizedPnl: "-150",
    });
    expect(neg.accountLeverage.toFixed()).toBe("0");
  });

  it("无持仓（totalNotional=0）→ accountLeverage 0", () => {
    const s = makeSummary({ totalNotional: "0", spotUsdcTotal: "1000", totalUnrealizedPnl: "0" });
    expect(s.accountLeverage.toFixed()).toBe("0");
  });
});

describe("AccountSummary — positions 查询", () => {
  it("hasOpenPositions：至少 1 个非 flat → true", () => {
    const s = makeSummary({
      positions: [makePosition("ETH", "0"), makePosition("BTC", "0.1")],
    });
    expect(s.hasOpenPositions).toBe(true);
  });

  it("hasOpenPositions：全 flat → false", () => {
    const s = makeSummary({
      positions: [makePosition("ETH", "0"), makePosition("BTC", "0")],
    });
    expect(s.hasOpenPositions).toBe(false);
  });

  it("hasOpenPositions：空数组 → false", () => {
    expect(makeSummary().hasOpenPositions).toBe(false);
  });

  it("findPosition hit / miss", () => {
    const s = makeSummary({
      positions: [makePosition("ETH", "1"), makePosition("BTC", "-0.1")],
    });
    expect(s.findPosition("ETH")?.coin).toBe("ETH");
    expect(s.findPosition("BTC")?.coin).toBe("BTC");
    expect(s.findPosition("DOGE")).toBeUndefined();
  });

  it("hasPosition：存在且非 flat 才 true", () => {
    const s = makeSummary({
      positions: [makePosition("ETH", "1"), makePosition("BTC", "0")],
    });
    expect(s.hasPosition("ETH")).toBe(true);
    expect(s.hasPosition("BTC")).toBe(false);
    expect(s.hasPosition("DOGE")).toBe(false);
  });

  it("getOpenPositions 过滤 flat", () => {
    const s = makeSummary({
      positions: [makePosition("ETH", "1"), makePosition("BTC", "0"), makePosition("SOL", "-2")],
    });
    const open = s.getOpenPositions();
    expect(open).toHaveLength(2);
    expect(open.map((p) => p.coin)).toEqual(["ETH", "SOL"]);
  });
});

describe("accountSummaryFromAccountState mapper", () => {
  function rawState(positions: AccountPosition[]): AccountState {
    return {
      address: ADDR,
      accountValue: "5000.00",
      totalMarginUsed: "1234.56",
      withdrawable: "3765.44",
      positions,
    };
  }

  it("空 positions 合法", () => {
    const s = accountSummaryFromAccountState(rawState([]));
    expect(s.positions).toEqual([]);
    expect(s.accountValue.toFixed()).toBe("5000");
    expect(s.hasOpenPositions).toBe(false);
  });

  it("透传 maintenanceMarginUsed / totalNotional（DTO → entity）", () => {
    const s = accountSummaryFromAccountState({
      ...rawState([]),
      crossAccountValue: "4987.5",
      maintenanceMarginUsed: "12.5",
      totalNotional: "3000",
    });
    expect(s.crossAccountValue?.toFixed()).toBe("4987.5");
    expect(s.maintenanceMarginUsed.toFixed()).toBe("12.5");
    expect(s.totalNotional.toFixed()).toBe("3000");
  });

  it("缺 maintenanceMarginUsed / totalNotional → 归 0（向后兼容）", () => {
    const s = accountSummaryFromAccountState(rawState([]));
    expect(s.maintenanceMarginUsed.toFixed()).toBe("0");
    expect(s.totalNotional.toFixed()).toBe("0");
  });

  it("positions 顺序保持 + 内嵌 entity 化", () => {
    const positions: AccountPosition[] = [
      {
        coin: "ETH",
        szi: "1.5",
        entryPx: "2311",
        leverage: 10,
        marginMode: "cross",
        liquidationPx: "1800",
      },
      {
        coin: "BTC",
        szi: "-0.05",
        entryPx: "74000",
        leverage: 25,
        marginMode: "isolated",
        liquidationPx: "82000",
      },
    ];
    const s = accountSummaryFromAccountState(rawState(positions));
    expect(s.positions).toHaveLength(2);
    expect(s.positions[0]).toBeInstanceOf(Position);
    expect(s.positions[0]?.coin).toBe("ETH");
    expect(s.positions[0]?.isLong).toBe(true);
    expect(s.positions[1]?.coin).toBe("BTC");
    expect(s.positions[1]?.isShort).toBe(true);
    expect(s.positions[1]?.isIsolated).toBe(true);
  });
});

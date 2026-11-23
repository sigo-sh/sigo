import BigNumber from "bignumber.js";

import { accountOf, reserveOf } from "../domain/calculators/lendingFixtures.fixture";
import { LendingReserve } from "../domain/LendingModels";
import { projectEarnTables, sortBorrowRows, sortSupplyRows } from "./earnTables";

const USDC = 0;
const HYPE = 150;
const USDH = 360;
const USDT = 268;

const reserves = [
  reserveOf(USDH, "0", "1"),
  reserveOf(USDT, "0", "1"),
  reserveOf(HYPE, "0.65", "40"),
  reserveOf(USDC, "0", "1"),
];
const tokens = [
  { index: USDC, name: "USDC", displayName: "USDC", szDecimals: 8, weiDecimals: 8 },
  { index: HYPE, name: "HYPE", displayName: "HYPE", szDecimals: 2, weiDecimals: 8 },
  { index: USDH, name: "USDH", displayName: "USDH", szDecimals: 2, weiDecimals: 8 },
  // L1 名 TZERO、显示名 USDT（testnet 1204，ADR-0167）：行名 / 排序走显示名。
  { index: USDT, name: "TZERO", displayName: "USDT", szDecimals: 2, weiDecimals: 8 },
];
const spotBalances = [
  { token: HYPE, total: new BigNumber(3), available: new BigNumber(3) },
  { token: USDC, total: new BigNumber(0), available: new BigNumber(0) },
];

describe("projectEarnTables", () => {
  const account = accountOf([
    { token: HYPE, supply: "100", supplyBasis: "100" },
    { token: USDC, supply: "25.5", supplyBasis: "25", borrow: "2000", borrowBasis: "1999" },
  ]);

  it("Supply Table 列全部 reserve（不按模式过滤），USDH 无供给时隐藏；Borrow Table 只列 Quote Reserve", () => {
    for (const accountMode of ["default", "unifiedAccount", "portfolioMargin"] as const) {
      const tables = projectEarnTables({
        manualBorrowEnabled: true,
        reserves,
        tokens,
        account,
        accountMode,
        spotBalances,
      });
      expect(tables.supply.rows.map((row) => row.asset)).toEqual(["HYPE", "USDC", "USDT"]);
      expect(tables.borrow.rows.map((row) => row.asset)).toEqual(["USDC", "USDT"]);
    }
  });

  it("USDH 有持仓时才显示", () => {
    const withUsdh = accountOf([{ token: USDH, supply: "1", borrow: "1" }]);
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: withUsdh,
      accountMode: "default",
      spotBalances,
    });
    expect(tables.supply.rows.some((row) => row.token === USDH)).toBe(true);
    expect(tables.borrow.rows.some((row) => row.token === USDH)).toBe(true);
    expect(tables.supply.rows.find((row) => row.token === USDH)?.actions.supply).toEqual({
      enabled: false,
      reason: "unsuppliableReserve",
    });
  });

  it("行内派生：角色、数量精度、利息、清算价、可取、可借", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances,
    });
    const hype = tables.supply.rows.find((row) => row.token === HYPE);
    const usdcSupply = tables.supply.rows.find((row) => row.token === USDC);
    const usdcBorrow = tables.borrow.rows.find((row) => row.token === USDC);

    expect(hype?.role).toBe("collateral");
    expect(hype?.quantityDecimals).toBe(2);
    expect(hype?.yourInterestEarned).toBe("notApplicable");
    // 2000 / (100 × 0.825)
    expect(hype?.liquidationPrice?.kind === "price" && hype.liquidationPrice.value.toFixed(4)).toBe(
      "24.2424",
    );
    expect(hype?.actions).toEqual({ supply: { enabled: true }, withdraw: { enabled: true } });

    expect(usdcSupply?.role).toBe("quote");
    expect(usdcSupply?.quantityDecimals).toBe(2);
    expect(usdcSupply?.yourInterestEarned).toEqual(new BigNumber("0.5"));
    expect(usdcSupply?.liquidationPrice).toEqual({ kind: "none" });
    expect(usdcSupply?.availableToWithdraw?.toFixed()).toBe("25.5");
    expect(usdcSupply?.actions.supply).toEqual({ enabled: false, reason: "noSpotAvailable" });

    // 100 × 40 × 0.65 − 2000 = 600
    expect(tables.availableToBorrow?.toFixed()).toBe("600");
    expect(hype?.availableToWithdraw?.toFixed()).toBe("23.07692307692307692308");
    expect(usdcBorrow?.apy).toEqual(new BigNumber(0));
    expect(usdcBorrow?.yourInterestOwed?.toFixed()).toBe("1");
    expect(usdcBorrow?.maxBorrow?.toFixed()).toBe("600");
    expect(usdcBorrow?.actions).toEqual({
      borrow: { enabled: true },
      repay: { enabled: true, route: "borrowLend" },
    });
    expect(tables.header.withdraw).toEqual({ enabled: true, token: HYPE });
  });

  it("Borrow 行 APY 取 borrowYearlyRate，Supply 行取 supplyYearlyRate", () => {
    const usdc = new LendingReserve({
      token: USDC,
      supplyYearlyRate: "0.03",
      borrowYearlyRate: "0.07",
      oraclePx: "1",
      ltv: "0",
      totalSupplied: "100",
      totalBorrowed: "40",
    });
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves: [usdc],
      tokens,
      account: undefined,
      accountMode: undefined,
      spotBalances: undefined,
    });
    expect(tables.supply.rows[0]?.apy.toFixed()).toBe("0.03");
    expect(tables.borrow.rows[0]?.apy.toFixed()).toBe("0.07");
    expect(tables.borrow.rows[0]?.totalBorrowed.toFixed()).toBe("40");
  });

  it("账户 unknown：持仓列 unknown，动作 fail closed", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: undefined,
      accountMode: "default",
      spotBalances,
    });
    const hype = tables.supply.rows.find((row) => row.token === HYPE);
    expect(hype?.yourSupplied).toBeUndefined();
    expect(hype?.liquidationPrice).toBeUndefined();
    expect(hype?.availableToWithdraw).toBeUndefined();
    expect(hype?.actions.supply).toEqual({ enabled: false, reason: "notReady" });
    expect(tables.availableToBorrow).toBeUndefined();
  });

  it("Spot 余额未就绪 ⇒ 行内 Supply 读不到可用余额而禁用", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances: undefined,
    });
    expect(tables.supply.rows.find((row) => row.token === HYPE)?.actions.supply).toEqual({
      enabled: false,
      reason: "noSpotAvailable",
    });
  });

  it("Portfolio Margin：隐藏利息列，清算价走 PM 公式", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "portfolioMargin",
      spotBalances: [
        {
          token: HYPE,
          total: new BigNumber(100),
          available: new BigNumber(100),
          availableAfterMaintenance: new BigNumber(25),
        },
      ],
    });
    expect(tables.supply.columns).not.toContain("yourInterestEarned");
    expect(tables.borrow.columns).not.toContain("yourInterestOwed");
    const hype = tables.supply.rows.find((row) => row.token === HYPE);
    expect(hype?.liquidationPrice?.kind === "price" && hype.liquidationPrice.value.toFixed()).toBe(
      "30",
    );
  });

  it("缺或非法 token metadata 抛可诊断错误，不显示裸 index", () => {
    expect(() =>
      projectEarnTables({
        manualBorrowEnabled: true,
        reserves,
        tokens: tokens.slice(1),
        account,
        accountMode: "default",
        spotBalances,
      }),
    ).toThrow("Missing spot token metadata for lending reserve 0");
    expect(() =>
      projectEarnTables({
        manualBorrowEnabled: true,
        reserves,
        tokens: tokens.map((token) =>
          token.index === HYPE ? { ...token, szDecimals: -1 } : token,
        ),
        account,
        accountMode: "default",
        spotBalances,
      }),
    ).toThrow("Invalid spot token metadata for lending reserve 150");
  });
});

describe("projectEarnTables · 弹窗选项", () => {
  const account = accountOf([
    { token: HYPE, supply: "1", supplyBasis: "1" },
    { token: USDC, supply: "25.5", supplyBasis: "25", borrow: "10", borrowBasis: "10" },
  ]);

  it("Supply 弹窗：Quote 组（Supply to Earn）在前、Collateral 组（Supply to Borrow）在后，组内保持协议顺序，排除 USDH", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances,
    });
    expect(
      tables.dialogs.supply.map((group) => ({
        role: group.role,
        assets: group.options.map((option) => option.asset),
      })),
    ).toEqual([
      { role: "quote", assets: ["USDT", "USDC"] },
      { role: "collateral", assets: ["HYPE"] },
    ]);
  });

  it("Supply 弹窗选项带 Spot available：余额就绪时缺 token 记 0，未就绪为 unknown", () => {
    const ready = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances,
    });
    const options = ready.dialogs.supply.flatMap((group) => group.options);
    expect(options.find((option) => option.token === HYPE)?.spotAvailable?.toFixed()).toBe("3");
    expect(options.find((option) => option.token === USDT)?.spotAvailable?.toFixed()).toBe("0");

    const unknown = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances: undefined,
    });
    expect(
      unknown.dialogs.supply
        .flatMap((group) => group.options)
        .every((option) => option.spotAvailable === undefined),
    ).toBe(true);
  });

  it("Withdraw 弹窗：列全部 reserve（含 USDH），协议顺序，带 Total Supplied 与 Available To Withdraw", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances,
    });
    expect(tables.dialogs.withdraw.map((option) => option.asset)).toEqual([
      "USDH",
      "USDT",
      "HYPE",
      "USDC",
    ]);
    const hype = tables.dialogs.withdraw.find((option) => option.token === HYPE);
    expect(hype?.role).toBe("collateral");
    expect(hype?.yourSupplied?.toFixed()).toBe("1");
    // (1 × 40 × 0.65 − 10) / (40 × 0.65) = 16 / 26
    expect(hype?.availableToWithdraw?.toFixed(8)).toBe("0.61538462");
    const usdc = tables.dialogs.withdraw.find((option) => option.token === USDC);
    expect(usdc?.availableToWithdraw?.toFixed()).toBe("25.5");
  });

  it("Borrow 弹窗：Borrow Table 的 Quote Reserve（协议顺序，USDH 无借款时排除），MAX = Max Borrow", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: accountOf([
        { token: HYPE, supply: "1" },
        { token: USDC, borrow: "10" },
      ]),
      accountMode: "default",
      spotBalances,
    });
    expect(tables.dialogs.borrow.map((option) => option.asset)).toEqual(["USDT", "USDC"]);
    // 1 × 40 × 0.65 − 10 = 16
    expect(tables.dialogs.borrow.map((option) => option.maxBorrow?.toFixed())).toEqual([
      "16",
      "16",
    ]);
  });

  it("Repay 弹窗：只列有借款的 reserve，带 Total Borrowed 与 MAX = min(borrowed + 10^-wei, Spot available)", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: accountOf([
        { token: HYPE, supply: "1" },
        { token: USDC, borrow: "10.00000057" },
      ]),
      accountMode: "default",
      spotBalances: [{ token: USDC, total: new BigNumber(300), available: new BigNumber(299.64) }],
    });
    expect(tables.dialogs.repay).toHaveLength(1);
    const usdc = tables.dialogs.repay[0];
    expect(usdc?.asset).toBe("USDC");
    expect(usdc?.totalBorrowed?.toFixed()).toBe("10.00000057");
    expect(usdc?.maxRepay?.toFixed()).toBe("10.00000058");

    const spotUnknown = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: accountOf([{ token: USDC, borrow: "1" }]),
      accountMode: "default",
      spotBalances: undefined,
    });
    expect(spotUnknown.dialogs.repay[0]?.capacity).toBeUndefined();
    expect(spotUnknown.dialogs.repay[0]?.maxRepay).toBeUndefined();
  });

  it("Portfolio Margin ⇒ Repay 弹窗选项为空（卖币还款另票），行内 Repay 路由为 portfolioMarginSell", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account,
      accountMode: "portfolioMargin",
      spotBalances,
    });
    expect(tables.dialogs.repay).toEqual([]);
    expect(tables.borrow.rows.find((row) => row.token === USDC)?.actions.repay).toEqual({
      enabled: true,
      route: "portfolioMarginSell",
    });
  });

  it("网络借款闸关闭 ⇒ 页头与行内 Borrow 置灰，Repay 不受影响", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: false,
      reserves,
      tokens,
      account,
      accountMode: "default",
      spotBalances,
    });
    expect(tables.header.borrow).toEqual({ enabled: false, reason: "manualBorrowDisabled" });
    expect(tables.borrow.rows.every((row) => !row.actions.borrow.enabled)).toBe(true);
    expect(tables.header.repay).toEqual({ enabled: true, route: "borrowLend", token: USDC });
  });

  it("账户 unknown ⇒ Withdraw 选项的供给量与可取量 unknown", () => {
    const tables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: undefined,
      accountMode: "default",
      spotBalances,
    });
    const hype = tables.dialogs.withdraw.find((option) => option.token === HYPE);
    expect(hype?.yourSupplied).toBeUndefined();
    expect(hype?.availableToWithdraw).toBeUndefined();
  });
});

describe("排序", () => {
  const tables = projectEarnTables({
    manualBorrowEnabled: true,
    reserves,
    tokens,
    account: accountOf([
      { token: HYPE, supply: "100" },
      { token: USDC, supply: "2", borrow: "2000" },
    ]),
    accountMode: "default",
    spotBalances,
  });

  it("BigNumber 比较，none 清算价按 0、N/A 利息按 0", () => {
    expect(
      sortSupplyRows(tables.supply.rows, { key: "liquidationPrice", direction: "desc" }).map(
        (row) => row.asset,
      ),
    ).toEqual(["HYPE", "USDT", "USDC"]);
    expect(
      sortSupplyRows(tables.supply.rows, { key: "yourSupplied", direction: "desc" }).map(
        (row) => row.asset,
      ),
    ).toEqual(["HYPE", "USDC", "USDT"]);
    expect(
      sortBorrowRows(tables.borrow.rows, { key: "yourBorrowed", direction: "asc" }).map(
        (row) => row.asset,
      ),
    ).toEqual(["USDT", "USDC"]);
  });

  it("Liquidation Price 全 none、Borrow APY 全同值时按 reserves wire 顺序回落", () => {
    const emptyAccountTables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: accountOf([]),
      accountMode: "default",
      spotBalances,
    });
    const supplyRows = emptyAccountTables.supply.rows;
    const borrowRows = emptyAccountTables.borrow.rows;
    const wireSupplyOrder = [USDT, HYPE, USDC];
    const wireBorrowOrder = [USDT, USDC];

    expect(supplyRows.every((row) => row.liquidationPrice?.kind === "none")).toBe(true);
    expect(supplyRows.map((row) => row.asset)).toEqual(["HYPE", "USDC", "USDT"]);
    expect(supplyRows.map((row) => [row.asset, row.reserveOrder])).toEqual([
      ["HYPE", 2],
      ["USDC", 3],
      ["USDT", 1],
    ]);
    expect(borrowRows.every((row) => row.apy.isEqualTo(borrowRows[0]!.apy))).toBe(true);
    expect(borrowRows.map((row) => row.asset)).toEqual(["USDC", "USDT"]);
    expect(borrowRows.map((row) => [row.asset, row.reserveOrder])).toEqual([
      ["USDC", 3],
      ["USDT", 1],
    ]);

    for (const direction of ["asc", "desc"] as const) {
      for (const rows of [supplyRows, [...supplyRows].reverse()]) {
        expect(
          sortSupplyRows(rows, { key: "liquidationPrice", direction }).map((row) => row.token),
        ).toEqual(wireSupplyOrder);
      }
      for (const rows of [borrowRows, [...borrowRows].reverse()]) {
        expect(sortBorrowRows(rows, { key: "apy", direction }).map((row) => row.token)).toEqual(
          wireBorrowOrder,
        );
      }
    }
  });

  it("Your Supplied 同值按 wire 顺序、不同值按数值排序，rows 输入顺序不影响结果", () => {
    const valueTables = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: accountOf([{ token: HYPE, supply: "5" }]),
      accountMode: "default",
      spotBalances,
    });

    expect(
      sortSupplyRows([...valueTables.supply.rows].reverse(), {
        key: "yourSupplied",
        direction: "asc",
      }).map((row) => row.token),
    ).toEqual([USDT, USDC, HYPE]);
  });

  it("unknown 无论方向都排末尾", () => {
    const unknown = projectEarnTables({
      manualBorrowEnabled: true,
      reserves,
      tokens,
      account: undefined,
      accountMode: "default",
      spotBalances,
    }).supply.rows;
    const mixed = unknown.map((row) => ({
      ...row,
      yourSupplied: row.token === USDC ? new BigNumber(2) : undefined,
    }));
    for (const direction of ["asc", "desc"] as const) {
      expect(
        sortSupplyRows([...mixed].reverse(), { key: "yourSupplied", direction }).map(
          (row) => row.token,
        ),
      ).toEqual([USDC, USDT, HYPE]);
    }
  });
});

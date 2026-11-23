import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import { accountOf, reserveOf } from "./calculators/lendingFixtures.fixture";
import {
  earnActionDisabledReason,
  resolveBorrowRowActions,
  resolveEarnHeaderActions,
  resolveRepayAvailability,
  resolveSupplyRowActions,
  type EarnEligibilityFacts,
} from "./earnActionEligibility";

const USDC = 0;
const HYPE = 150;
const USDH = 360;
const reserves = [
  reserveOf(USDC, "0", "1"),
  reserveOf(HYPE, "0.65", "40"),
  reserveOf(USDH, "0", "1"),
];
const unsuppliableTokens = new Set([USDH]);

const MANUAL_MODES = ["default", "disabled", "unifiedAccount"] as const;
const ALL_MODES = [...MANUAL_MODES, "portfolioMargin"] as const;

/** 抵押 HYPE + 供给 USDC + 借 USDC：四动作在非 PM 下全部可用的账户。 */
const funded = accountOf([
  { token: HYPE, supply: "1" },
  { token: USDC, supply: "5", borrow: "10" },
]);

function facts(
  accountMode: AccountAbstractionMode | undefined,
  account = funded,
): EarnEligibilityFacts {
  return { accountMode, account, reserves, unsuppliableTokens, manualBorrowEnabled: true };
}

describe("页头四动作", () => {
  it.each(MANUAL_MODES)(
    "%s：网络借款闸关闭 ⇒ Borrow 置灰（manualBorrowDisabled），其余不受影响",
    (mode) => {
      const header = resolveEarnHeaderActions({ ...facts(mode), manualBorrowEnabled: false });
      expect(header.borrow).toEqual({ enabled: false, reason: "manualBorrowDisabled" });
      expect(header.repay).toEqual({ enabled: true, route: "borrowLend", token: USDC });
      expect(header.supply).toEqual({ enabled: true });
    },
  );

  it("portfolioMargin 原因优先于网络借款闸", () => {
    const header = resolveEarnHeaderActions({
      ...facts("portfolioMargin"),
      manualBorrowEnabled: false,
    });
    expect(header.borrow).toEqual({ enabled: false, reason: "portfolioMarginAutomatedBorrow" });
  });

  it.each(MANUAL_MODES)(
    "%s：有抵押供给 + 有借款 ⇒ 四动作可用，默认 token 取协议序第一个",
    (mode) => {
      const header = resolveEarnHeaderActions(facts(mode));
      expect(header.supply).toEqual({ enabled: true });
      expect(header.withdraw).toEqual({ enabled: true, token: USDC });
      expect(header.borrow).toEqual({ enabled: true });
      expect(header.repay).toEqual({ enabled: true, route: "borrowLend", token: USDC });
    },
  );

  it("portfolioMargin：Supply/Withdraw/Borrow 禁用且带官方原因，Repay 不禁用、改走卖币路由", () => {
    const header = resolveEarnHeaderActions(facts("portfolioMargin"));
    expect(header.supply).toEqual({ enabled: false, reason: "portfolioMarginManualLending" });
    expect(header.withdraw).toEqual({ enabled: false, reason: "portfolioMarginManualLending" });
    expect(header.borrow).toEqual({ enabled: false, reason: "portfolioMarginAutomatedBorrow" });
    expect(header.repay).toEqual({ enabled: true, route: "portfolioMarginSell", token: USDC });
  });

  it.each(MANUAL_MODES)(
    "%s：空账户 ⇒ Withdraw/Borrow/Repay 各带空态原因，Supply 仍可用",
    (mode) => {
      const header = resolveEarnHeaderActions(facts(mode, accountOf([])));
      expect(header.supply).toEqual({ enabled: true });
      expect(header.withdraw).toEqual({ enabled: false, reason: "noSuppliedAssets" });
      expect(header.borrow).toEqual({ enabled: false, reason: "noCollateralSupply" });
      expect(header.repay).toEqual({ enabled: false, reason: "noBorrows" });
    },
  );

  it("只供给 Quote Reserve 不算抵押 ⇒ Borrow 禁用", () => {
    const header = resolveEarnHeaderActions(
      facts("unifiedAccount", accountOf([{ token: USDC, supply: "100" }])),
    );
    expect(header.borrow).toEqual({ enabled: false, reason: "noCollateralSupply" });
  });

  it("portfolioMargin 空账户：Repay 仍按无借款禁用", () => {
    expect(resolveEarnHeaderActions(facts("portfolioMargin", accountOf([]))).repay).toEqual({
      enabled: false,
      reason: "noBorrows",
    });
  });

  it("只有 USDH 可选 ⇒ 页头 Supply 无可供给 reserve", () => {
    const header = resolveEarnHeaderActions({
      ...facts("default"),
      reserves: [reserveOf(USDH, "0", "1")],
    });
    expect(header.supply).toEqual({ enabled: false, reason: "noSuppliableReserve" });
  });

  it("账户模式 unknown ⇒ 四动作 fail closed", () => {
    const header = resolveEarnHeaderActions(facts(undefined));
    expect(header.supply).toEqual({ enabled: false, reason: "notReady" });
    expect(header.withdraw).toEqual({ enabled: false, reason: "notReady" });
    expect(header.borrow).toEqual({ enabled: false, reason: "notReady" });
    expect(header.repay).toEqual({ enabled: false, reason: "notReady", token: USDC });
  });

  it.each(ALL_MODES)("%s：Lending 账户状态 unknown ⇒ 四动作 fail closed（PM 原因优先）", (mode) => {
    const header = resolveEarnHeaderActions({ ...facts(mode), account: undefined });
    const pm = mode === "portfolioMargin";
    expect(header.supply).toEqual({
      enabled: false,
      reason: pm ? "portfolioMarginManualLending" : "notReady",
    });
    expect(header.withdraw.enabled).toBe(false);
    expect(header.borrow).toEqual({
      enabled: false,
      reason: pm ? "portfolioMarginAutomatedBorrow" : "notReady",
    });
    expect(header.repay).toEqual({ enabled: false, reason: "notReady" });
  });
});

describe("Supply Table 行内 Supply / Withdraw", () => {
  const available = new BigNumber("3");

  it.each(MANUAL_MODES)("%s：有 Spot available ⇒ Supply 可用；有供给 ⇒ Withdraw 可用", (mode) => {
    expect(resolveSupplyRowActions(facts(mode), { token: HYPE, spotAvailable: available })).toEqual(
      {
        supply: { enabled: true },
        withdraw: { enabled: true },
      },
    );
  });

  it.each(MANUAL_MODES)(
    "%s：Spot available ≤ 0 或读不到 ⇒ Supply 禁用；无供给 ⇒ Withdraw 禁用",
    (mode) => {
      const empty = accountOf([]);
      for (const spotAvailable of [new BigNumber(0), undefined]) {
        expect(resolveSupplyRowActions(facts(mode, empty), { token: HYPE, spotAvailable })).toEqual(
          {
            supply: { enabled: false, reason: "noSpotAvailable" },
            withdraw: { enabled: false, reason: "nothingSupplied" },
          },
        );
      }
    },
  );

  it.each(MANUAL_MODES)("%s：USDH 不开放手动供给", (mode) => {
    expect(
      resolveSupplyRowActions(facts(mode), { token: USDH, spotAvailable: available }).supply,
    ).toEqual({ enabled: false, reason: "unsuppliableReserve" });
  });

  it("portfolioMargin：行内 Supply / Withdraw 都禁用并带 PM 原因", () => {
    const reason = { enabled: false, reason: "portfolioMarginManualLending" };
    expect(
      resolveSupplyRowActions(facts("portfolioMargin"), { token: HYPE, spotAvailable: available }),
    ).toEqual({ supply: reason, withdraw: reason });
  });

  it("未就绪 ⇒ fail closed", () => {
    const reason = { enabled: false, reason: "notReady" };
    expect(
      resolveSupplyRowActions(facts(undefined), { token: HYPE, spotAvailable: available }),
    ).toEqual({ supply: reason, withdraw: reason });
    expect(
      resolveSupplyRowActions(
        { ...facts("default"), account: undefined },
        {
          token: HYPE,
          spotAvailable: available,
        },
      ),
    ).toEqual({ supply: reason, withdraw: reason });
  });
});

describe("Borrow Table 行内 Borrow / Repay", () => {
  it.each(MANUAL_MODES)(
    "%s：有抵押 ⇒ 任一 Quote Reserve 可借；有借款 ⇒ borrowLend 还款",
    (mode) => {
      expect(resolveBorrowRowActions(facts(mode), USDC)).toEqual({
        borrow: { enabled: true },
        repay: { enabled: true, route: "borrowLend" },
      });
      expect(resolveBorrowRowActions(facts(mode), USDH)).toEqual({
        borrow: { enabled: true },
        repay: { enabled: false, reason: "noBorrows" },
      });
    },
  );

  it.each(MANUAL_MODES)("%s：无抵押供给 ⇒ Borrow 禁用", (mode) => {
    expect(
      resolveBorrowRowActions(facts(mode, accountOf([{ token: USDC, borrow: "1" }])), USDC).borrow,
    ).toEqual({ enabled: false, reason: "noCollateralSupply" });
  });

  it("portfolioMargin：Borrow 禁用（自动借款），Repay 走卖币路由", () => {
    expect(resolveBorrowRowActions(facts("portfolioMargin"), USDC)).toEqual({
      borrow: { enabled: false, reason: "portfolioMarginAutomatedBorrow" },
      repay: { enabled: true, route: "portfolioMarginSell" },
    });
  });

  it("未就绪 ⇒ fail closed", () => {
    expect(resolveBorrowRowActions(facts(undefined), USDC)).toEqual({
      borrow: { enabled: false, reason: "notReady" },
      repay: { enabled: false, reason: "notReady" },
    });
  });
});

describe("resolveRepayAvailability（Trade 页 spot 行共用）", () => {
  it.each(ALL_MODES)("%s：账户状态 unknown ⇒ notReady，不当零债务", (mode) => {
    expect(
      resolveRepayAvailability({ accountMode: mode, account: undefined, token: USDC }),
    ).toEqual({ enabled: false, reason: "notReady" });
  });

  it("已确认零债务 ⇒ noBorrows", () => {
    expect(
      resolveRepayAvailability({ accountMode: "default", account: accountOf([]), token: USDC }),
    ).toEqual({ enabled: false, reason: "noBorrows" });
  });
});

describe("earnActionDisabledReason（禁用原因码，文案归壳）", () => {
  it("可用 ⇒ undefined", () => {
    expect(earnActionDisabledReason({ enabled: true })).toBeUndefined();
  });

  it.each([
    "portfolioMarginManualLending",
    "portfolioMarginAutomatedBorrow",
    "noSuppliedAssets",
    "manualBorrowDisabled",
    "noCollateralSupply",
    "noBorrows",
  ] as const)("官方有说明的原因 %s 原样透出", (reason) => {
    expect(earnActionDisabledReason({ enabled: false, reason })).toBe(reason);
  });

  it.each([
    "notReady",
    "noSuppliableReserve",
    "unsuppliableReserve",
    "noSpotAvailable",
    "nothingSupplied",
  ] as const)("官方只置灰的原因 %s ⇒ undefined", (reason) => {
    expect(earnActionDisabledReason({ enabled: false, reason })).toBeUndefined();
  });
});

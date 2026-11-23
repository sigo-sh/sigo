import {
  calculateAvailableToBorrow,
  calculateAvailableToWithdraw,
  calculateMaxBorrow,
} from "./borrowCapacity";
import { accountOf, reserveOf } from "./lendingFixtures.fixture";
import { calculateLendingUsdTotals } from "./lendingTotals";

const USDC = 0;
const HYPE = 150;
const reserves = [reserveOf(USDC, "0", "1"), reserveOf(HYPE, "0.65", "72.93")];

function totalsFor(account: ReturnType<typeof accountOf>) {
  const totals = calculateLendingUsdTotals(account, reserves);
  if (totals === undefined) throw new Error("unexpected unknown totals");
  return totals;
}

describe("Available To Borrow / Max Borrow", () => {
  it("spike：1 HYPE @72.93 × 0.65 − 10.00000057 USDC 借款", () => {
    const account = accountOf([
      { token: HYPE, supply: "1" },
      { token: USDC, supply: "10.0767", borrow: "10.00000057" },
    ]);
    const available = calculateAvailableToBorrow(totalsFor(account));
    // Quote Reserve 供给（ltv = 0）不贡献额度
    expect(available.toFixed()).toBe("37.40449943");
    expect(calculateMaxBorrow(available, reserveOf(USDC, "0", "1"))?.toFixed()).toBe("37.40449943");
    expect(calculateMaxBorrow(available, reserveOf(9, "0", "0.5"))?.toFixed()).toBe("74.80899886");
  });

  it("借款超额度时夹到 0；无价 reserve 的 Max Borrow 为 unknown", () => {
    const account = accountOf([
      { token: HYPE, supply: "0.1" },
      { token: USDC, borrow: "100" },
    ]);
    const available = calculateAvailableToBorrow(totalsFor(account));
    expect(available.toFixed()).toBe("0");
    expect(calculateMaxBorrow(available, reserveOf(9, "0", "0"))).toBeUndefined();
  });

  it("非零持仓缺 reserve ⇒ totals unknown", () => {
    expect(calculateLendingUsdTotals(accountOf([{ token: 42, supply: "1" }]), reserves)).toBe(
      undefined,
    );
    expect(calculateLendingUsdTotals(accountOf([{ token: 42 }]), reserves)).toBeDefined();
  });
});

describe("Available To Withdraw", () => {
  const account = accountOf([
    { token: HYPE, supply: "1" },
    { token: USDC, supply: "25", borrow: "10.00000057" },
  ]);
  const availableToBorrow = calculateAvailableToBorrow(totalsFor(account));

  it("Quote Reserve 全额可取（即使账户有债）", () => {
    expect(
      calculateAvailableToWithdraw({
        position: account.positionFor(USDC),
        reserve: reserveOf(USDC, "0", "1"),
        availableToBorrow,
      }).toFixed(),
    ).toBe("25");
  });

  it("Collateral Reserve 只可取未被借款锁住的部分（spike：官方显示 0.78906112，差额在 oracle 漂移内）", () => {
    const withdrawable = calculateAvailableToWithdraw({
      position: account.positionFor(HYPE),
      reserve: reserveOf(HYPE, "0.65", "72.93"),
      availableToBorrow,
    });
    expect(withdrawable.toFixed(8)).toBe("0.78904955");
  });

  it("Collateral Reserve 无债时全额可取", () => {
    const debtFree = accountOf([{ token: HYPE, supply: "1" }]);
    expect(
      calculateAvailableToWithdraw({
        position: debtFree.positionFor(HYPE),
        reserve: reserveOf(HYPE, "0.65", "72.93"),
        availableToBorrow: calculateAvailableToBorrow(totalsFor(debtFree)),
      }).toFixed(),
    ).toBe("1");
  });

  it("借款已吃满额度 ⇒ 抵押可取 0", () => {
    const locked = accountOf([
      { token: HYPE, supply: "1" },
      { token: USDC, borrow: "60" },
    ]);
    expect(
      calculateAvailableToWithdraw({
        position: locked.positionFor(HYPE),
        reserve: reserveOf(HYPE, "0.65", "72.93"),
        availableToBorrow: calculateAvailableToBorrow(totalsFor(locked)),
      }).toFixed(),
    ).toBe("0");
  });
});

import { describe, expect, it } from "vitest";

import { EarnAction, type EarnActionOperation } from "../../domain/EarnAction";
import { projectEarnActionRows } from "./earnActionRows";

const tokens = [{ name: "USDC", displayName: "USDC" }];

function action(operation: EarnActionOperation, time: number, amount = "3.0", token = "USDC") {
  return new EarnAction({
    time,
    hash: `0x${String(time)}`,
    token,
    operation,
    amount,
    interestAmount: "0.00000054",
  });
}

describe("projectEarnActionRows", () => {
  it("supply/repay 为 Trading Account → Earn 且 −amount；borrow/withdraw 反向 +amount；不计利息", () => {
    const rows = projectEarnActionRows(
      [action("supply", 1), action("repay", 2), action("borrow", 3), action("withdraw", 4)],
      "unifiedAccount",
      tokens,
    );

    expect(
      rows.map((row) => [
        row.operation,
        row.source,
        row.destination,
        row.accountValueChange.toFixed(),
      ]),
    ).toEqual([
      ["withdraw", "earn", "tradingAccount", "3"],
      ["borrow", "earn", "tradingAccount", "3"],
      ["repay", "tradingAccount", "earn", "-3"],
      ["supply", "tradingAccount", "earn", "-3"],
    ]);
  });

  it("Portfolio Margin 也叫 Trading Account；分离余额账户叫 Spot", () => {
    const supply = [action("supply", 1)];
    expect(projectEarnActionRows(supply, "portfolioMargin", tokens)[0]?.source).toBe(
      "tradingAccount",
    );
    expect(projectEarnActionRows(supply, "disabled", tokens)[0]?.source).toBe("spot");
    expect(projectEarnActionRows(supply, "dexAbstraction", tokens)[0]?.source).toBe("spot");
  });

  it("asset 取 Spot Token Display Name，token 保留 L1 名；元数据缺该 token 时退回 L1 名", () => {
    const rows = projectEarnActionRows(
      [action("supply", 2, "1", "TZERO"), action("supply", 1, "1", "FOO")],
      "disabled",
      [{ name: "TZERO", displayName: "USDT" }],
    );
    expect(rows.map((row) => [row.token, row.asset])).toEqual([
      ["TZERO", "USDT"],
      ["FOO", "FOO"],
    ]);
  });
});

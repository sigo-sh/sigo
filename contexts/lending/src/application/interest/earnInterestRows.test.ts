import { EarnInterestRecord } from "../../domain/EarnInterest";
import { projectEarnInterestRows } from "./earnInterestRows";

const tokens = [
  { index: 0, name: "USDC", displayName: "USDC", szDecimals: 8, weiDecimals: 8 },
  { index: 1, name: "TZERO", displayName: "USDT", szDecimals: 2, weiDecimals: 6 },
];

describe("projectEarnInterestRows", () => {
  it("按 token 名取 weiDecimals 作展示精度；未知 token 回落 8（同官方 bundle）；asset 走显示名", () => {
    const rows = projectEarnInterestRows(
      [
        new EarnInterestRecord({ time: 2, token: "TZERO", borrow: "0.5", supply: "0" }),
        new EarnInterestRecord({ time: 1, token: "FOO", borrow: "0", supply: "0.1" }),
      ],
      tokens,
    );

    expect(rows.map((row) => [row.id, row.decimals, row.token, row.asset])).toEqual([
      ["2-TZERO", 6, "TZERO", "USDT"],
      ["1-FOO", 8, "FOO", "FOO"],
    ]);
    expect(rows[0]?.paid.toFixed()).toBe("-0.5");
    expect(rows[0]?.earned.isZero()).toBe(true);
  });
});

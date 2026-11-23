import { describe, expect, it } from "vitest";

import type { SpotBalanceFields } from "@sigla/spot";
import { SpotBalance } from "@sigla/spot/testing";

import {
  projectPortfolioBalances,
  type PortfolioBalanceTokenMeta,
} from "./projectPortfolioBalances";

const HYPE_TOKEN_ID = "0x0d01dc56dcaaca66ad901c959b4011ec";

function balance(fields: Partial<SpotBalanceFields> & Pick<SpotBalanceFields, "coin" | "token">) {
  return new SpotBalance({ total: "1", hold: "0", entryNtl: "0", ...fields });
}

const tokens: Readonly<Partial<Record<number, PortfolioBalanceTokenMeta>>> = {
  0: { tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054", weiDecimals: 8 },
  150: { tokenId: HYPE_TOKEN_ID, weiDecimals: 8, fullName: "Hyperliquid" },
  200: { tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2", weiDecimals: 5 },
};
const tokenFor = (token: number) => tokens[token];

describe("projectPortfolioBalances", () => {
  it("每行带结构化 contract 身份：native / token / unknown", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "USDC", token: 0, total: "100" }),
        balance({ coin: "HYPE", token: 150, total: "2", entryNtl: "50" }),
        balance({ coin: "GHOST", token: 9999, total: "3", entryNtl: "1" }),
      ],
      markPxFor: (b) => (b.coin === "HYPE" ? "30" : null),
      tokenFor,
    });

    expect(balances.map((row) => [row.coin, row.contract])).toEqual([
      ["USDC", { kind: "native" }],
      ["HYPE", { kind: "token", tokenId: HYPE_TOKEN_ID }],
      ["GHOST", { kind: "unknown" }],
    ]);
  });

  it("每行带 HL spot token index——资产动作（Send）按它定位 token，不解析展示用 id", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "USDC", token: 0, total: "100" }),
        balance({ coin: "HYPE", token: 150, total: "2", entryNtl: "50" }),
      ],
      markPxFor: (b) => (b.coin === "HYPE" ? "30" : null),
      tokenFor,
    });

    expect(balances.map((row) => [row.coin, row.tokenIndex])).toEqual([
      ["USDC", 0],
      ["HYPE", 150],
    ]);
  });

  it("按 USDC 估值降序；估不出值的沉底保持原序，估值 / PNL 皆为 null（不臆造 $0 / 假亏损）", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "GHOST", token: 9999, total: "3", entryNtl: "1" }),
        balance({ coin: "USDC", token: 0, total: "100" }),
        balance({ coin: "PURR", token: 200, total: "1000", entryNtl: "300" }),
        balance({ coin: "HYPE", token: 150, total: "2", entryNtl: "50" }),
        balance({ coin: "NOPX", token: 300, total: "5", entryNtl: "2" }),
      ],
      markPxFor: (b) => ({ HYPE: "30", PURR: "0.2" })[b.coin] ?? null,
      tokenFor,
    });

    expect(balances.map((row) => [row.coin, row.value])).toEqual([
      ["PURR", "$200.00"],
      ["USDC", "$100.00"],
      ["HYPE", "$60.00"],
      ["GHOST", null],
      ["NOPX", null],
    ]);
    const ghost = balances.find((row) => row.coin === "GHOST");
    expect(ghost).toMatchObject({ pnl: null, pnlTone: "neutral" });
  });

  it("PNL (ROE %) 与 web Balances 同口径；USDC 无成本口径为 null", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "USDC", token: 0, total: "100" }),
        balance({ coin: "HYPE", token: 150, total: "2", entryNtl: "50" }),
        balance({ coin: "PURR", token: 200, total: "1000", entryNtl: "300" }),
      ],
      markPxFor: (b) => ({ HYPE: "30", PURR: "0.2" })[b.coin] ?? null,
      tokenFor,
    });

    const [purr, usdc, hype] = balances;
    expect(usdc).toMatchObject({ pnl: null, pnlTone: "neutral" });
    expect(hype).toMatchObject({ pnl: "+$10.00 (+20.0%)", pnlTone: "up" });
    expect(purr).toMatchObject({ pnl: "-$100.00 (-33.3%)", pnlTone: "down" });
  });

  it("零 PNL 同 web Balances PnlCell：带 `+`、着涨色", () => {
    const { balances } = projectPortfolioBalances({
      balances: [balance({ coin: "HYPE", token: 150, total: "2", entryNtl: "60" })],
      markPxFor: () => "30",
      tokenFor,
    });

    expect(balances[0]).toMatchObject({ pnl: "+$0.00 (+0.0%)", pnlTone: "up" });
  });

  it("USDC 估值同 web Balances 向下截到分，千分位", () => {
    const { balances } = projectPortfolioBalances({
      balances: [balance({ coin: "HYPE", token: 150, total: "634.53736719" })],
      markPxFor: () => "1",
      tokenFor,
    });

    expect(balances[0]?.value).toBe("$634.53");

    const { balances: big } = projectPortfolioBalances({
      balances: [balance({ coin: "HYPE", token: 150, total: "1234.5678" })],
      markPxFor: () => "10",
      tokenFor,
    });
    expect(big[0]?.value).toBe("$12,345.67");
  });

  it("数量按 token weiDecimals 向下截断、千分位、无单位；元数据未到为 null", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "PURR", token: 200, total: "12345.678919", hold: "45.000009" }),
        balance({ coin: "GHOST", token: 9999, total: "3" }),
      ],
      markPxFor: () => null,
      tokenFor,
    });

    expect(balances[0]).toMatchObject({ total: "12,345.67891", available: "12,300.67891" });
    expect(balances[1]).toMatchObject({ total: null, available: null });
  });

  it("全称取 spot 发布的 fullName，未发布为 null", () => {
    const { balances } = projectPortfolioBalances({
      balances: [
        balance({ coin: "HYPE", token: 150, total: "2" }),
        balance({ coin: "PURR", token: 200, total: "1" }),
      ],
      markPxFor: () => "1",
      tokenFor,
    });

    expect(balances.map((row) => [row.coin, row.fullName])).toEqual([
      ["HYPE", "Hyperliquid"],
      ["PURR", null],
    ]);
  });
});

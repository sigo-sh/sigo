import { describe, expect, it } from "vitest";

import { AccountSummary } from "../../domain/entities/AccountSummary";
import { Position, type PositionFields } from "../../domain/entities/Position";
import { findPositionInDexes, projectVisiblePositions } from "./positionsSelectors";

function position(overrides: Partial<PositionFields> = {}): Position {
  return new Position({
    coin: "ETH",
    signedSize: "1",
    entryPrice: "2000",
    leverage: 10,
    marginMode: "cross",
    ...overrides,
  });
}

function account(positions: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: "0x0000000000000000000000000000000000000001",
    accountValue: "100",
    totalMarginUsed: "0",
    withdrawable: "100",
    positions,
  });
}

const ethMarket = { coin: "ETH" } as never;
const btcMarket = { coin: "BTC" } as never;
const tslaMarket = { coin: "xyz:TSLA" } as never;
const byCoin = new Map([
  ["ETH", ethMarket],
  ["BTC", btcMarket],
  ["xyz:TSLA", tslaMarket],
]);

describe("projectVisiblePositions — surface 最终可见持仓", () => {
  const eth = position({ coin: "ETH" });
  const btc = position({ coin: "BTC" });

  it("全部非 flat 且查得到 market 的仓位原序保留，并带上所属 DEX 的账户切片", () => {
    const main = account([eth, btc]);
    expect(projectVisiblePositions([{ dex: "", account: main }], byCoin)).toEqual([
      { position: eth, market: ethMarket, account: main },
      { position: btc, market: btcMarket, account: main },
    ]);
  });

  it("逐 DEX 展开：HIP-3 持仓对着自己 DEX 的切片，不借主 DEX", () => {
    const tsla = position({ coin: "xyz:TSLA" });
    const main = account([eth]);
    const xyz = account([tsla]);
    const visible = projectVisiblePositions(
      [
        { dex: "", account: main },
        { dex: "xyz", account: xyz },
      ],
      byCoin,
    );
    expect(visible.map((v) => [v.position.coin, v.account])).toEqual([
      ["ETH", main],
      ["xyz:TSLA", xyz],
    ]);
  });

  it("flat 仓（size=0）剔除", () => {
    const flat = position({ coin: "BTC", signedSize: "0" });
    expect(
      projectVisiblePositions([{ dex: "", account: account([eth, flat]) }], byCoin).map(
        (v) => v.position.coin,
      ),
    ).toEqual(["ETH"]);
  });

  it("coin 查不到 market → 丢弃（无 assetIndex 不可下单）", () => {
    const doge = position({ coin: "DOGE" });
    expect(
      projectVisiblePositions([{ dex: "", account: account([eth, doge]) }], byCoin).map(
        (v) => v.position.coin,
      ),
    ).toEqual(["ETH"]);
  });
});

describe("findPositionInDexes — 跨 DEX 查 coin（SIGLA-1310）", () => {
  it("主 DEX 无仓、xyz 有仓：按完整 coin 在 HIP-3 切片里命中", () => {
    const tsla = position({ coin: "xyz:TSLA" });
    const main = account([]);
    const xyz = account([tsla]);
    const dexes = [
      { dex: "", account: main },
      { dex: "xyz", account: xyz },
    ];
    expect(findPositionInDexes(dexes, "xyz:TSLA")).toBe(tsla);
    expect(findPositionInDexes(dexes, "TSLA")).toBeUndefined();
  });

  it("同名 base 不同 DEX（ETH vs xyz:ETH）不串：各自只命中自己的切片", () => {
    const mainEth = position({ coin: "ETH" });
    const xyzEth = position({ coin: "xyz:ETH" });
    const dexes = [
      { dex: "", account: account([mainEth]) },
      { dex: "xyz", account: account([xyzEth]) },
    ];
    expect(findPositionInDexes(dexes, "ETH")).toBe(mainEth);
    expect(findPositionInDexes(dexes, "xyz:ETH")).toBe(xyzEth);
  });

  it("未就绪（undefined）或查无该 coin → undefined", () => {
    expect(findPositionInDexes(undefined, "ETH")).toBeUndefined();
    expect(
      findPositionInDexes([{ dex: "", account: account([position({ coin: "ETH" })]) }], "DOGE"),
    ).toBeUndefined();
  });
});

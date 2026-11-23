/**
 * bridgePickerOptions — token 列的排序（充值 / 提现共用）。
 *
 * 钉死的两条：**热门币按固定顺序置顶** + **其余字母序**（大小写不敏感）。这是壳的**布局决策**
 * （非领域规则），且**只排序不增删**——不在实时响应里的热门币自然缺席、绝不注入空位。
 */
import { describe, expect, it } from "vitest";

import type { SupportedChain } from "@sigla/prediction";

import { tokenOptions } from "./bridgePickerOptions";

/** `tokenOptions` 只读 `chain.assets[].symbol`，故最小 fixture 只给 symbol。 */
const chain = (chainId: string, symbols: readonly string[]): SupportedChain =>
  ({ chainId, assets: symbols.map((symbol) => ({ symbol })) }) as unknown as SupportedChain;

const symbolsOf = (chains: readonly SupportedChain[]): string[] =>
  tokenOptions(chains).map((o) => o.value);

describe("tokenOptions — 排序", () => {
  it("热门币按固定顺序置顶，其余字母序在后", () => {
    // 乱序喂入（含热门与非热门混在多条链上）
    const chains = [
      chain("1", ["BNB", "cbBTC", "USDT", "1INCH"]),
      chain("137", ["ARB", "BAT", "USDC.e", "USDC"]),
    ];
    expect(symbolsOf(chains)).toEqual([
      // —— head：固定顺序 ——
      "USDC",
      "USDC.e",
      "USDT",
      "ARB",
      "BNB",
      // —— tail：字母序（大小写不敏感 ⇒ 1INCH 在字母前、cbBTC 归 C） ——
      "1INCH",
      "BAT",
      "cbBTC",
    ]);
  });

  it("缺席的热门币不占空位、不报错（只排序不注入）", () => {
    // 响应里没有 USDC.e / ARB / BNB
    const chains = [chain("1", ["USDT", "DAI", "USDC"])];
    expect(symbolsOf(chains)).toEqual(["USDC", "USDT", "DAI"]);
  });

  it("跨链同名 symbol 去重（distinct）", () => {
    const chains = [chain("1", ["USDC", "USDT"]), chain("137", ["USDC", "WETH"])];
    expect(symbolsOf(chains)).toEqual(["USDC", "USDT", "WETH"]);
  });

  it("label / discKey 与 value 同为 symbol", () => {
    const [first] = tokenOptions([chain("1", ["USDC"])]);
    expect(first).toEqual({ value: "USDC", label: "USDC", discKey: "USDC" });
  });
});

import { describe, expect, it } from "vitest";

import {
  groupBoundPerpCoinsOf,
  marketsBoundToGroupKey,
  parseGroupMarketRef,
  resolveMarketGroup,
  type GroupMarketUniverse,
} from "./groupMarketBinding";

const TOKEN = {
  ubtc: "0x8f254b963e8468305d409b33aa137c67",
  hype: "0x0d01dc56dcaaca66ad901c959b4011ec",
  pump26: "0x2b1a3f5f7b8b0ce3b6b1a5c7a9d0e1f2",
  purr: "0xc1fb593aeffbeb02f85e0308e9956a90",
  fakeHype: "0x1111111111111111111111111111111a",
  dupA: "0x2222222222222222222222222222222b",
  dupB: "0x3333333333333333333333333333333c",
};

/** 一份夹具化的三 context 市场快照（名字与 index 取自 mainnet 的形状，ADR-0280 §2）。 */
const UNIVERSE: GroupMarketUniverse = {
  perps: [
    { coin: "BTC", tradable: true },
    { coin: "HYPE", tradable: true },
    { coin: "OLD", tradable: false },
    { coin: "xyz:TSLA", tradable: true },
    { coin: "para:TSLA", tradable: true },
    { coin: "evil:HYPE", tradable: true },
  ],
  spotTokens: [
    // 官方显示名表：197 UBTC → BTC（锚）、26 PUMP → PUMP-26（不对应锚）。
    { tokenId: TOKEN.ubtc, index: 197, name: "UBTC", displayName: "BTC", tradable: true },
    { tokenId: TOKEN.pump26, index: 26, name: "PUMP", displayName: "PUMP-26", tradable: true },
    { tokenId: TOKEN.hype, index: 150, name: "HYPE", displayName: "HYPE", tradable: true },
    { tokenId: TOKEN.purr, index: 1, name: "PURR", displayName: "PURR", tradable: true },
    // 两个都叫 DUP 的 token：同名多个，一律独立。
    { tokenId: TOKEN.dupA, index: 401, name: "DUP", displayName: "DUP", tradable: true },
    { tokenId: TOKEN.dupB, index: 402, name: "DUP", displayName: "DUP", tradable: false },
  ],
  outcomes: [
    { outcomeId: 1473, questionId: 198, series: null, name: "EPL winner", tradable: true },
    { outcomeId: 1474, questionId: 198, series: null, name: "EPL winner", tradable: true },
    { outcomeId: 900, questionId: null, series: null, name: "Fed cut in Dec?", tradable: true },
    {
      outcomeId: 3001,
      questionId: null,
      series: { className: "priceBinary", underlying: "BTC", period: "1d" },
      name: "BTC above 84601 on Oct 4?",
      tradable: true,
    },
    {
      outcomeId: 3002,
      questionId: null,
      series: { className: "priceBinary", underlying: "BTC", period: "1d" },
      name: "BTC above 86000 on Oct 5?",
      tradable: true,
    },
    { outcomeId: 77, questionId: null, series: null, name: "Settled", tradable: false },
  ],
};

function keyOf(market: string): string | null {
  const ref = parseGroupMarketRef(market);
  if (ref === null) throw new Error(`bad ref ${market}`);
  return resolveMarketGroup(ref, UNIVERSE, null)?.groupKey ?? null;
}

describe("市场 → 群键（ADR-0280 §2 自动解析规则）", () => {
  it.each([
    // 主 dex perp 是锚。
    ["perp:BTC", "asset:BTC"],
    ["perp:HYPE", "asset:HYPE"],
    // spot：官方显示名 = 锚 → 并入锚群（UBTC → BTC）。
    [`spot:${TOKEN.ubtc}`, "asset:BTC"],
    // spot：L1 名 = 锚且全网唯一 → 并入（HYPE spot → HYPE）。
    [`spot:${TOKEN.hype}`, "asset:HYPE"],
    // spot：显示名表命中但不对应锚 → 独立群。
    [`spot:${TOKEN.pump26}`, `asset:spot:${TOKEN.pump26}`],
    // spot：不对应任何锚 → 独立群。
    [`spot:${TOKEN.purr}`, `asset:spot:${TOKEN.purr}`],
    // spot：同名多个 → 独立群。
    [`spot:${TOKEN.dupA}`, `asset:spot:${TOKEN.dupA}`],
    // HIP-3：借锚名不自动并（evil:HYPE）。
    ["perp:evil:HYPE", "asset:hip3:evil:HYPE"],
    // HIP-3：不同 dex 的同名非锚资产共群。
    ["perp:xyz:TSLA", "asset:TSLA"],
    ["perp:para:TSLA", "asset:TSLA"],
    // outcome 三种群键。
    ["outcome:1473", "outcome:question:198"],
    ["outcome:1474", "outcome:question:198"],
    ["outcome:900", "outcome:standalone:900"],
    ["outcome:3001", "outcome:recurring:priceBinary:BTC:1d"],
    ["outcome:3002", "outcome:recurring:priceBinary:BTC:1d"],
  ])("%s → %s", (market, groupKey) => {
    expect(keyOf(market)).toBe(groupKey);
  });

  it("spot：某个 token 的 L1 名等于锚，但另有 token 显示成同名 → 独立（防借名挂进锚群）", () => {
    const universe: GroupMarketUniverse = {
      ...UNIVERSE,
      spotTokens: [
        ...UNIVERSE.spotTokens,
        { tokenId: TOKEN.fakeHype, index: 999, name: "HYPE", displayName: "HYPE", tradable: true },
      ],
    };
    const ref = parseGroupMarketRef(`spot:${TOKEN.hype}`)!;
    expect(resolveMarketGroup(ref, universe, null)?.groupKey).toBe(`asset:spot:${TOKEN.hype}`);
  });

  it("spot：显示名表命中但不对应锚时，仍按 L1 名规则判（ADR-0280 §2 规则 3 的「否则」）", () => {
    // mainnet 形状：164 MON 显示成 MONPRO，383 UMON 显示成 MON；主 dex 有 MON 锚。
    const mon = "0x4444444444444444444444444444444d";
    const umon = "0x5555555555555555555555555555555e";
    const universe: GroupMarketUniverse = {
      perps: [{ coin: "MON", tradable: true }],
      spotTokens: [
        { tokenId: mon, index: 164, name: "MON", displayName: "MONPRO", tradable: true },
        { tokenId: umon, index: 383, name: "UMON", displayName: "MON", tradable: true },
      ],
      outcomes: [],
    };
    const keyIn = (tokenId: string) =>
      resolveMarketGroup(parseGroupMarketRef(`spot:${tokenId}`)!, universe, null)?.groupKey;
    expect(keyIn(umon)).toBe("asset:MON");
    // L1 名 MON 等于锚，但全网另有 token 显示成 MON → 不唯一 → 独立。
    expect(keyIn(mon)).toBe(`asset:spot:${mon}`);
    // 表命中、不对应锚、L1 名唯一且等于锚 → 按「否则」规则并入。
    const solo: GroupMarketUniverse = {
      perps: [{ coin: "ABC", tradable: true }],
      spotTokens: [{ tokenId: mon, index: 7, name: "ABC", displayName: "ABC-7", tradable: true }],
      outcomes: [],
    };
    expect(resolveMarketGroup(parseGroupMarketRef(`spot:${mon}`)!, solo, null)?.groupKey).toBe(
      "asset:ABC",
    );
  });

  it("spot：同名多个的独立群，群名带 index 后缀区分（官方表没覆盖到的同名）", () => {
    expect(
      resolveMarketGroup(parseGroupMarketRef(`spot:${TOKEN.dupA}`)!, UNIVERSE, null)?.name,
    ).toBe("DUP-401");
  });

  it("不可交易或不在快照里的市场没有群", () => {
    expect(keyOf("perp:OLD")).toBeNull();
    expect(keyOf("perp:NOPE")).toBeNull();
    expect(keyOf(`spot:${TOKEN.dupB}`)).toBeNull();
    expect(keyOf("outcome:77")).toBeNull();
  });

  it("运营覆盖优先于自动规则", () => {
    const ref = parseGroupMarketRef("perp:evil:HYPE")!;
    expect(resolveMarketGroup(ref, UNIVERSE, "asset:HYPE")).toMatchObject({
      groupKey: "asset:HYPE",
      origin: "asset",
    });
  });

  it("群资料由群键与元数据派生：名字、来源与默认 official（非锚独立群不挂）", () => {
    const resolve = (market: string) =>
      resolveMarketGroup(parseGroupMarketRef(market)!, UNIVERSE, null);
    expect(resolve("perp:BTC")).toEqual({
      groupKey: "asset:BTC",
      origin: "asset",
      name: "BTC",
      official: true,
    });
    expect(resolve("perp:xyz:TSLA")).toMatchObject({ name: "TSLA", official: true });
    expect(resolve("perp:evil:HYPE")).toMatchObject({ name: "HYPE (evil)", official: false });
    expect(resolve(`spot:${TOKEN.pump26}`)).toMatchObject({ name: "PUMP-26", official: false });
    expect(resolve("outcome:1473")).toEqual({
      groupKey: "outcome:question:198",
      origin: "outcome",
      name: "EPL winner",
      official: true,
    });
    expect(resolve("outcome:3001")).toMatchObject({ name: "BTC · 1d", official: true });
  });

  it("落地时持久化：快照里解析到同一群键的全部可交易市场", () => {
    expect(marketsBoundToGroupKey("asset:BTC", UNIVERSE)).toEqual([
      "perp:BTC",
      `spot:${TOKEN.ubtc}`,
    ]);
    expect(marketsBoundToGroupKey("asset:TSLA", UNIVERSE)).toEqual([
      "perp:xyz:TSLA",
      "perp:para:TSLA",
    ]);
    expect(marketsBoundToGroupKey("outcome:recurring:priceBinary:BTC:1d", UNIVERSE)).toEqual([
      "outcome:3001",
      "outcome:3002",
    ]);
  });
});

describe("市场引用的形状", () => {
  it.each(["perp:BTC", "perp:xyz:TSLA", `spot:${TOKEN.ubtc}`, "outcome:1473"])("%s 合法", (raw) => {
    expect(parseGroupMarketRef(raw)).not.toBeNull();
  });

  it("spot tokenId 大小写归一", () => {
    expect(parseGroupMarketRef(`spot:${TOKEN.ubtc.toUpperCase().replace("0X", "0x")}`)).toEqual({
      kind: "spot",
      tokenId: TOKEN.ubtc,
    });
  });

  it.each(["", "BTC", "perp:", "spot:0x12", "outcome:-1", "outcome:01x", "perp:a b", "x:BTC"])(
    "%s 不合法",
    (raw) => {
      expect(parseGroupMarketRef(raw)).toBeNull();
    },
  );
});

describe("自动群绑定 → 持仓徽章看的币（SIGLA-2328）", () => {
  it("只取 perp 绑定的 coin（spot / outcome / 坏值丢掉），去重保序", () => {
    expect(
      groupBoundPerpCoinsOf([
        "perp:HYPE",
        `spot:${TOKEN.hype}`,
        "outcome:12",
        "perp:xyz:TSLA",
        "perp:HYPE",
        "garbage",
      ]),
    ).toEqual(["HYPE", "xyz:TSLA"]);
  });

  it("outcome 群没有 perp 绑定 → 空", () => {
    expect(groupBoundPerpCoinsOf(["outcome:3", "outcome:4"])).toEqual([]);
  });
});

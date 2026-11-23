/**
 * SpotTokenDirectory：反查语义与「数组序第一个」的逐字保序，以及按快照身份缓存。
 * 保序这条是行为等价的关键——原实现是 `markets.find(...)`，同 token 多 quote 时取第一条。
 */
import { describe, expect, it } from "vitest";

import {
  SpotTokenDirectory,
  spotTokenDirectoryFor,
  type SpotMarketDirectoryRow,
  type SpotTokenDirectoryRow,
} from "./SpotTokenDirectory";

function market(
  tokenIdx: number,
  quote: string,
  wsCoin: string,
  contractAddress: string | null = `0x${String(tokenIdx)}`,
): SpotMarketDirectoryRow {
  return { tokenIdx, quote, wsCoin, contractAddress };
}

function token(
  index: number,
  weiDecimals: number,
  isHyperEvmNative = false,
  name = `T${String(index)}`,
  displayName = name,
): SpotTokenDirectoryRow {
  return { index, name, displayName, weiDecimals, isHyperEvmNative };
}

describe("SpotTokenDirectory", () => {
  it("按 token 反查 USDC 市场 / 任一市场 / 元数据 / weiDecimals", () => {
    const directory = new SpotTokenDirectory(
      [market(150, "USDC", "@1035"), market(1, "USDC", "@107")],
      [token(150, 8), token(1, 5)],
    );

    expect(directory.usdcMarketFor(150)?.wsCoin).toBe("@1035");
    expect(directory.hasUsdcMarket(150)).toBe(true);
    expect(directory.marketFor(150)?.contractAddress).toBe("0x150");
    expect(directory.tokenFor(1)?.weiDecimals).toBe(5);
    expect(directory.weiDecimalsFor(150)).toBe(8);
  });

  it("同 token 多市场时取数组序第一条（与 markets.find 逐字一致）", () => {
    const directory = new SpotTokenDirectory(
      [
        market(150, "HYPE", "@2000", "0xhype-quoted"),
        market(150, "USDC", "@1035", "0xusdc-quoted"),
        market(150, "USDC", "@1036", "0xlater"),
      ],
      [],
    );

    // marketFor 不挑 quote：第一条就是 HYPE 报价那条。
    expect(directory.marketFor(150)?.wsCoin).toBe("@2000");
    // usdcMarketFor 只在 USDC 报价里取第一条。
    expect(directory.usdcMarketFor(150)?.wsCoin).toBe("@1035");
  });

  it("按 L1 名查显示名（ledger feeToken 等只带名字的字段），查无原样返回", () => {
    const directory = new SpotTokenDirectory(
      [],
      [token(1204, 8, false, "TZERO", "USDT"), token(0, 8, false, "USDC")],
    );

    expect(directory.displayNameOf("TZERO")).toBe("USDT");
    expect(directory.displayNameOf("USDC")).toBe("USDC");
    expect(directory.displayNameOf("FOO")).toBe("FOO");
  });

  it("无 USDC 市场 / 未知 token 一律 undefined，不伪造", () => {
    const directory = new SpotTokenDirectory([market(150, "HYPE", "@2000")], [token(150, 8)]);

    expect(directory.usdcMarketFor(150)).toBeUndefined();
    expect(directory.hasUsdcMarket(150)).toBe(false);
    expect(directory.marketFor(999)).toBeUndefined();
    expect(directory.tokenFor(999)).toBeUndefined();
    expect(directory.weiDecimalsFor(999)).toBeUndefined();
  });

  it("HyperEVM gas token 由 finalized metadata 定位，取第一个命中", () => {
    const directory = new SpotTokenDirectory(
      [],
      [token(0, 8), token(150, 8, true), token(151, 8, true)],
    );
    expect(directory.hyperEvmGasToken?.index).toBe(150);

    expect(new SpotTokenDirectory([], [token(0, 8)]).hyperEvmGasToken).toBeUndefined();
  });
});

describe("spotTokenDirectoryFor", () => {
  it("同一对快照身份只建一次索引；任一侧换身份即重建", () => {
    const markets = [market(150, "USDC", "@1035")];
    const tokens = [token(150, 8)];

    expect(spotTokenDirectoryFor(markets, tokens)).toBe(spotTokenDirectoryFor(markets, tokens));
    expect(spotTokenDirectoryFor(markets, [...tokens])).not.toBe(
      spotTokenDirectoryFor(markets, tokens),
    );
    expect(spotTokenDirectoryFor([...markets], tokens)).not.toBe(
      spotTokenDirectoryFor(markets, tokens),
    );
  });

  it("🔒 复杂度护栏：反查次数与市场数无关（ADR-0131 决策 1）", () => {
    // 1000 个市场、200 次反查——若退回线性扫描即 200 × 1000 次比较。
    const markets = Array.from({ length: 1000 }, (_, i) => market(i, "USDC", `@${String(i)}`));
    const tokens = Array.from({ length: 1000 }, (_, i) => token(i, 8));

    let reads = 0;
    const counted = markets.map((row) => ({
      ...row,
      get quote() {
        reads += 1;
        return row.quote;
      },
    }));

    const directory = spotTokenDirectoryFor(counted, tokens);
    const afterBuild = reads;
    for (let i = 0; i < 200; i += 1) directory.usdcMarketFor(i);

    // 建索引读一趟；之后 200 次反查一次都不再碰市场数组。
    expect(afterBuild).toBe(1000);
    expect(reads).toBe(1000);
  });
});

import BigNumber from "bignumber.js";
import { deflateSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";

import restFixture from "../../testing/fixtures/l2-incremental/differential-rest.json";
import wireFixture from "../../testing/fixtures/l2-incremental/wire-fixtures.json";
import { L2IncrementalBook } from "./L2IncrementalBook";

describe("L2IncrementalBook wire contract", () => {
  it("还原真实28组合的s/u/c链，与624份同time REST逐档一致", () => {
    let comparisons = 0;
    for (const fixture of wireFixture.fixtures) {
      const codec = new L2IncrementalBook(fixture.coin);
      const states = fixture.frames.map(({ frame }) => codec.accept(frame));
      for (const rest of restFixture.filter(
        (entry) => entry.id === fixture.id && entry.coin === fixture.coin,
      )) {
        const actual = states.find((state) => state?.time === rest.response.time);
        const expected = rest.response.levels.map((side) =>
          side.map(({ px, sz }) => ({
            px: new BigNumber(px).toFixed(),
            sz: new BigNumber(sz).toFixed(),
          })),
        );
        expect(actual?.levels).toEqual(expected);
        comparisons++;
      }
    }
    expect(comparisons).toBe(624);
  });

  it("压缩炸弹在固定输出上限内拒绝", () => {
    const codec = new L2IncrementalBook("ETH");
    codec.accept({ s: { coin: "ETH", time: 1, levels: [[], []] } });
    const text =
      JSON.stringify({ c: "ETH", t: 2, l: [[], []], r: [[], []] }) + " ".repeat(8 * 1024 * 1024);
    const encoded = btoa(String.fromCharCode(...deflateSync(strToU8(text))));
    expect(() => codec.accept({ c: encoded })).toThrow(/超限/);
  });

  it("同链旧s时间回退要拒绝，reset后新epoch首s可从旧time重建", () => {
    const codec = new L2IncrementalBook("ETH");
    codec.accept({ s: { coin: "ETH", time: 2, levels: [[], []] } });
    const older = { s: { coin: "ETH", time: 1, levels: [[], []] } };
    expect(() => codec.accept(older)).toThrow(/回退/);
    codec.reset();
    expect(codec.accept(older)?.time).toBe(1);
  });
});

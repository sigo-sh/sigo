import { describe, expect, it } from "vitest";

import { equityCompareGeometry } from "./equityCompareGeometry";

// 回测权益图（2026-11-23 策略稿 v68）：策略与买入持有共用纵轴，最高点在上边距、最低点在下边距；点不够或没测到宽度不画。
describe("equityCompareGeometry", () => {
  it("两条线共用刻度：最高值在顶（y = 8）、最低值在底（y = 高 − 8）", () => {
    const geometry = equityCompareGeometry(
      [
        { equity: "1000", buyAndHold: "1000" },
        { equity: "1200", buyAndHold: "900" },
      ],
      100,
      116,
    );
    expect(geometry).toEqual({
      strategy: "M0 74.7 L100 8",
      hold: "M0 74.7 L100 108",
      grid: [8, 58, 108],
    });
  });

  it("点太多时等距抽到 120 个，首尾保留", () => {
    const points = Array.from({ length: 1000 }, (_, index) => ({
      equity: String(index),
      buyAndHold: "0",
    }));
    const geometry = equityCompareGeometry(points, 119, 116);
    const segments = geometry?.strategy.split(" L") ?? [];
    expect(segments).toHaveLength(120);
    expect(segments[0]).toBe("M0 108");
    expect(segments.at(-1)).toBe("119 8");
  });

  it("不足两个点、没测到宽度：不画", () => {
    expect(equityCompareGeometry([{ equity: "1", buyAndHold: "1" }], 100, 116)).toBeNull();
    expect(
      equityCompareGeometry(
        [
          { equity: "1", buyAndHold: "1" },
          { equity: "2", buyAndHold: "2" },
        ],
        0,
        116,
      ),
    ).toBeNull();
  });
});

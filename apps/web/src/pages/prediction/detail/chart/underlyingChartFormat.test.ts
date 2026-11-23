import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  axisDecimalsForTicks,
  axisGutterWidth,
  formatAxisUnderlyingPrice,
  makeUnderlyingTimeTickFormatter,
  tickTextAnchor,
} from "./underlyingChartFormat";

/** 概率图的 `MARGIN.right`，刻度带宽度的下限。 */
const MIN_GUTTER = 46;

describe("axisDecimalsForTicks — 小数位跟步长不跟量级", () => {
  it.each([
    ["BTC 步长 50", [63_900, 63_950, 64_000], 0],
    ["ETH 步长 5", [3120, 3125, 3130], 0],
    ["步长 1", [152, 153, 154], 0],
    ["步长 0.1", [1.2, 1.3, 1.4], 1],
    ["步长 0.01", [0.31, 0.32, 0.33], 2],
    ["步长 0.005", [0.05, 0.055, 0.06], 3],
    ["DOGE 步长 0.0002", [0.0724, 0.0726, 0.0728], 4],
  ])("%s", (_label, ticks, expected) => {
    expect(axisDecimalsForTicks(ticks, 1)).toBe(expected);
  });

  it("对 d3 刻度值的浮点尾巴免疫（步长实测为 0.19999999999999998 而非 0.2）", () => {
    const ticks = [0.1, 0.30000000000000004, 0.5];
    expect(ticks[1]! - ticks[0]!).not.toBe(0.2); // 前提自证：差值真的带尾巴
    expect(axisDecimalsForTicks(ticks, 1)).toBe(1);
  });

  it("整十次幂步长不因 log10 误差多吐一位", () => {
    expect(axisDecimalsForTicks([0.001, 0.002], 1)).toBe(3);
    expect(axisDecimalsForTicks([1, 2], 1)).toBe(0);
  });

  it("刻度不足两个 → 回落到整域跨度当步长", () => {
    expect(axisDecimalsForTicks([64_000], 500)).toBe(0);
    expect(axisDecimalsForTicks([], 0.004)).toBe(3);
  });

  it("退化步长（≤0 / 非有限）→ 0 位兜底，不抛", () => {
    expect(axisDecimalsForTicks([5, 5], 0)).toBe(0);
    expect(axisDecimalsForTicks([], Number.NaN)).toBe(0);
  });
});

describe("formatAxisUnderlyingPrice — 官方形态 `$` + 千分位 + 步长决定的小数位", () => {
  it("BTC 零小数带千分位", () => {
    expect(formatAxisUnderlyingPrice(new BigNumber(64_150), 0)).toBe("$64,150");
  });

  it("六位数量级不裁字（BTC 破 10 万）", () => {
    expect(formatAxisUnderlyingPrice(new BigNumber(100_150), 0)).toBe("$100,150");
  });

  it("便士级标的保住有效数字", () => {
    expect(formatAxisUnderlyingPrice(new BigNumber(0.0725), 4)).toBe("$0.0725");
  });
});

describe("axisGutterWidth — 刻度带宽度跟最长标签，不钉死", () => {
  it("🔴 DOGE 6 位小数（原方案钉死的 60px 在此裁字）要到 64px", () => {
    // 实测：`$0.070210` 实宽 ≈50px，60px 带宽扣掉 4px 缝只剩 48px ⇒ 末位被 SVG 裁掉一竖。
    expect(axisGutterWidth(["$0.070210", "$0.070205"], MIN_GUTTER)).toBe(64);
  });

  it("BTC 零小数比 60 还省", () => {
    expect(axisGutterWidth(["$64,480", "$64,520"], MIN_GUTTER)).toBe(52);
  });

  it("取最长那条，不取首条", () => {
    expect(axisGutterWidth(["$152", "$0.070210"], MIN_GUTTER)).toBe(64);
  });

  it("短标签落回下限——不让价格图的曲线区比概率图更宽（切档时会忽宽忽窄）", () => {
    expect(axisGutterWidth(["$152", "$155"], MIN_GUTTER)).toBe(MIN_GUTTER);
    expect(axisGutterWidth([], MIN_GUTTER)).toBe(MIN_GUTTER);
  });
});

describe("tickTextAnchor — 只把真会越界的那个刻度改左对齐", () => {
  const LABEL = "18:19:00"; // 8 字符 ⇒ 半宽 24.8px

  it("🔴 x≈0 的刻度改左对齐（居中会溢出 SVG 左缘，实测读成 `19:00`）", () => {
    expect(tickTextAnchor(0, LABEL, 4)).toBe("start");
  });

  it("图区内部的刻度保持居中", () => {
    expect(tickTextAnchor(100, LABEL, 4)).toBe("middle");
  });

  it("边界：左侧可用空间刚够半个标签就不再挪", () => {
    expect(tickTextAnchor(20, LABEL, 4)).toBe("start");
    expect(tickTextAnchor(21, LABEL, 4)).toBe("middle");
  });

  it("左侧留白越大越不需要挪", () => {
    expect(tickTextAnchor(0, LABEL, 30)).toBe("middle");
  });
});

describe("makeUnderlyingTimeTickFormatter — 按跨度选粒度", () => {
  const SAMPLE = new Date("2026-07-30T07:40:05Z");
  /** `HH:mm:ss` 有两个冒号、`HH:mm` 只有一个——绕开 locale / 时区差异。 */
  const colons = (text: string): number => text.split(":").length - 1;

  it("5m 窗刚开盘（跨度 60s）带秒——否则四个刻度全印成同一个 `15:40`", () => {
    expect(colons(makeUnderlyingTimeTickFormatter(60_000)(SAMPLE))).toBe(2);
  });

  it("跨度 9 分钟仍带秒", () => {
    expect(colons(makeUnderlyingTimeTickFormatter(9 * 60_000)(SAMPLE))).toBe(2);
  });

  it("跨度 10 分钟起不带秒（边界闭在长档一侧）", () => {
    expect(colons(makeUnderlyingTimeTickFormatter(10 * 60_000)(SAMPLE))).toBe(1);
  });

  it("daily 档（跨度 24h）不带秒", () => {
    expect(colons(makeUnderlyingTimeTickFormatter(86_400_000)(SAMPLE))).toBe(1);
  });
});

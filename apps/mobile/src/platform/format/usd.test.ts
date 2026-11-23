import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatCapacityQuote, formatOfficialQuote } from "@sigla/shared-kernel";

import {
  formatCapacityUsd,
  formatEstimatedUsd,
  formatOfficialUsd,
  formatSignedUsd,
  formatWholeUsdAmount,
  formatWireUsd,
  pnlTone,
} from "./usd";

// 第三位取 5：FLOOR 与 HALF_UP 在这里必然分叉，门选错测试就红（ADR-0132 的 `.005` 边界）。
const SPLIT = "1234.565";

describe("mobile USD 展示口径锚在 kernel 四门（ADR-0132 / SIGLA-739）", () => {
  it("镜像门与权威源逐位一致（HALF_UP），符号排在 $ 外", () => {
    expect(formatOfficialUsd(new BigNumber(SPLIT))).toBe(`$${formatOfficialQuote(SPLIT)}`);
    expect(formatOfficialUsd(new BigNumber(SPLIT))).toBe("$1,234.57");
    expect(formatOfficialUsd(new BigNumber(`-${SPLIT}`))).toBe("-$1,234.57");
    expect(formatOfficialUsd(new BigNumber("1234567.9"))).toBe("$1,234,567.90");
    expect(formatOfficialUsd(new BigNumber("0"))).toBe("$0.00");
    expect(formatOfficialUsd(new BigNumber("1234.564999999999999999"))).toBe("$1,234.56");
  });

  it("容量门 / wire 门永不夸大（FLOOR），与镜像门在半分边界分叉", () => {
    expect(formatCapacityUsd(new BigNumber(SPLIT))).toBe(`$${formatCapacityQuote(SPLIT)}`);
    expect(formatCapacityUsd(new BigNumber(SPLIT))).toBe("$1,234.56");
    expect(formatWireUsd(new BigNumber(SPLIT))).toBe("$1,234.56");
    // 8.057 的可用量显示成 8.06，用户点 Max 就吃 reject——这正是容量门存在的理由。
    expect(formatCapacityUsd(new BigNumber("8.057"))).toBe("$8.05");
  });

  it("负值也不向上：进门的是带符号真值，不是 abs()", () => {
    // 先 abs 再 FLOOR 会印成 `-$8.05`，显示的余额多于真实的 -8.057——方向就反了。
    expect(formatCapacityUsd(new BigNumber("-8.057"))).toBe("-$8.06");
    expect(formatWireUsd(new BigNumber("-8.057"))).toBe("-$8.06");
    // 镜像门 HALF_UP 关于零对称，两侧同量级。
    expect(formatOfficialUsd(new BigNumber("-8.055"))).toBe("-$8.06");
    expect(formatOfficialUsd(new BigNumber("8.055"))).toBe("$8.06");
  });

  it("带号盈亏：符号取自原值，零不带号", () => {
    expect(formatSignedUsd(new BigNumber(SPLIT))).toBe("+$1,234.57");
    expect(formatSignedUsd(new BigNumber(`-${SPLIT}`))).toBe("-$1,234.57");
    expect(formatSignedUsd(new BigNumber("0"))).toBe("$0.00");
  });

  it("缺失或非有限值不臆造为零", () => {
    for (const format of [formatOfficialUsd, formatCapacityUsd, formatWireUsd, formatSignedUsd]) {
      expect(format(undefined)).toBe("--");
      expect(format(new BigNumber("NaN"))).toBe("--");
      expect(format(new BigNumber(Infinity))).toBe("--");
    }
  });

  it("margin-tier 名义额是整数档位口径，不带 $ 也不带小数", () => {
    expect(formatWholeUsdAmount(new BigNumber("1234567.9"))).toBe("1,234,568");
  });
});

describe("盈亏着色：pnlTone 走 signTone 显示零带（SIGLA-1605）", () => {
  it("正 long / 负 short；零、缺省、不足半分 ⇒ neutral（SIGLA-1605 中性一种口径）", () => {
    expect(pnlTone(new BigNumber("1.2"))).toBe("long");
    expect(pnlTone(new BigNumber("-0.01"))).toBe("short");
    expect(pnlTone(new BigNumber("-0.004"))).toBe("neutral");
    expect(pnlTone(new BigNumber(0))).toBe("neutral");
    expect(pnlTone(undefined)).toBe("neutral");
  });
});

describe("约花费 formatEstimatedUsd（SIGLA-1656）", () => {
  it("≥ 一分走镜像门（HALF_UP 两位）并带 ≈；不足一分印 < $0.01，不另起舍位", () => {
    expect(formatEstimatedUsd(new BigNumber("0.125"))).toBe("≈ $0.13");
    expect(formatEstimatedUsd(new BigNumber("1234.5"))).toBe("≈ $1,234.50");
    expect(formatEstimatedUsd(new BigNumber("0.01"))).toBe("≈ $0.01");
    expect(formatEstimatedUsd(new BigNumber("0.0099"))).toBe("< $0.01");
    expect(formatEstimatedUsd(new BigNumber("0"))).toBe("≈ $0.00");
  });

  it("缺失 / 非有限 / 负值印 --", () => {
    expect(formatEstimatedUsd(undefined)).toBe("--");
    expect(formatEstimatedUsd(new BigNumber(NaN))).toBe("--");
    expect(formatEstimatedUsd(new BigNumber("-0.5"))).toBe("--");
  });
});

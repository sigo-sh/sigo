import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_NUMBER_FORMAT,
  formatOfficialQuote,
  numberFormatConfig,
} from "@sigla/shared-kernel";

import { formatPercent, formatSignedUsd, formatUsd } from "./amountFormat";

// 第三位取 5：FLOOR 与 HALF_UP 在这里必然分叉，口径漂了测试就红。
const SPLIT = "1234.565";

afterEach(() => {
  numberFormatConfig.set(DEFAULT_NUMBER_FORMAT);
});

describe("金额展示口径锚在 kernel 四门（ADR-0132 / SIGLA-738）", () => {
  it("组合金额走镜像门，与权威源逐位一致（不是 FLOOR）", () => {
    expect(formatUsd(SPLIT)).toBe(`$${formatOfficialQuote(SPLIT)}`);
    expect(formatUsd(SPLIT)).toBe("$1,234.57");
  });

  it("带号 PnL 的符号取自原值，绝对值进镜像门", () => {
    expect(formatSignedUsd(SPLIT)).toBe("+$1,234.57");
    expect(formatSignedUsd(`-${SPLIT}`)).toBe("-$1,234.57");
    expect(formatSignedUsd("0")).toBe("$0.00");
  });

  it("百分比走无量纲门（两位），千分位仍在", () => {
    expect(formatPercent("1234.565")).toBe("1,234.57%");
    expect(formatPercent("-0.005")).toBe("-0.01%");
  });
});

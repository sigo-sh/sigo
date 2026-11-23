import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { formatTokenAmount } from "./tokenAmount";

describe("formatTokenAmount", () => {
  it("按 weiDecimals 向下取整，绝不把余额印大", () => {
    expect(formatTokenAmount(new BigNumber("0.999999999"), 4)).toBe("0.9999");
    expect(formatTokenAmount(new BigNumber("1.00005"), 4)).toBe("1");
  });

  it("不补零：整数印整数，小数只印到有效位", () => {
    expect(formatTokenAmount(new BigNumber("100"), 8)).toBe("100");
    expect(formatTokenAmount(new BigNumber("2.5"), 8)).toBe("2.5");
  });

  it("高精度 token 按自己的 weiDecimals 保留 dust，不被抹成 0", () => {
    expect(formatTokenAmount(new BigNumber("0.00001234"), 8)).toBe("0.00001234");
  });

  it("weiDecimals 未到时回落 4 位，同样向下取整", () => {
    expect(formatTokenAmount(new BigNumber("0.00001234"), null)).toBe("0");
    expect(formatTokenAmount(new BigNumber("12.34567"), null)).toBe("12.3456");
  });

  it("千分位分组（与其余展示口径一致）", () => {
    expect(formatTokenAmount(new BigNumber("1234567.5"), 2)).toBe("1,234,567.5");
  });
});

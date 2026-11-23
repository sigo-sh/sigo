import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { outcomePnlCellDisplay } from "./outcomePositionCellSelectors";

describe("outcomePnlCellDisplay", () => {
  it("正 PNL：+$ 前缀、text-long，ROE 1 位小数带号", () => {
    const display = outcomePnlCellDisplay(new BigNumber("4.4"), new BigNumber("55"));

    expect(display.text).toBe("+$4.40");
    expect(display.roeText).toBe("(+55.0%)");
    expect(display.className).toBe("text-long");
  });

  it("负 PNL：-$ 前缀（取绝对值格式化）、text-short", () => {
    const display = outcomePnlCellDisplay(new BigNumber("-2.5"), new BigNumber("-12.345"));

    expect(display.text).toBe("-$2.50");
    expect(display.roeText).toBe("(-12.3%)");
    expect(display.className).toBe("text-short");
  });

  it("entryNtl=0 强制归零时仍按非负展示（符号 +，ROE +0.0%）", () => {
    const display = outcomePnlCellDisplay(new BigNumber(0), new BigNumber(0));

    expect(display.text).toBe("+$0.00");
    expect(display.roeText).toBe("(+0.0%)");
    expect(display.className).toBe("text-long");
  });
});

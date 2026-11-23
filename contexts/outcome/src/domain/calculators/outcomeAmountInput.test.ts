import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  addOutcomeAmountQuote,
  appendOutcomeAmountKey,
  maxOutcomeAmount,
  outcomeAmountMaxDecimals,
} from "./outcomeAmountInput";

const VALUE = { basis: "value", szDecimals: 2 } as const;
const SIZE = { basis: "size", szDecimals: 2 } as const;

describe("appendOutcomeAmountKey —— 金额档（quote）", () => {
  it("数字与小数点依次写入；前导 0 归一", () => {
    expect(appendOutcomeAmountKey("", "2", VALUE)).toBe("2");
    expect(appendOutcomeAmountKey("2", "5", VALUE)).toBe("25");
    expect(appendOutcomeAmountKey("", ".", VALUE)).toBe("0.");
    expect(appendOutcomeAmountKey("25", ".", VALUE)).toBe("25.");
    expect(appendOutcomeAmountKey("0", "5", VALUE)).toBe("5");
  });

  it("金额档最多 2 位小数：第三位与第二个小数点被拒（草稿不动）", () => {
    expect(outcomeAmountMaxDecimals(VALUE)).toBe(2);
    expect(appendOutcomeAmountKey("25.1", "2", VALUE)).toBe("25.12");
    expect(appendOutcomeAmountKey("25.12", "3", VALUE)).toBeNull();
    expect(appendOutcomeAmountKey("25.12", ".", VALUE)).toBeNull();
  });

  it("非数字键恒拒；空串退格仍是空串、退格只删最后一个字符", () => {
    expect(appendOutcomeAmountKey("25", "a", VALUE)).toBeNull();
    expect(appendOutcomeAmountKey("25", "-", VALUE)).toBeNull();
    expect(appendOutcomeAmountKey("", "delete", VALUE)).toBe("");
    expect(appendOutcomeAmountKey("25.1", "delete", VALUE)).toBe("25.");
  });
});

describe("appendOutcomeAmountKey —— 份额档（share）", () => {
  it("精度跟随协议 lot（szDecimals=2 时 2 位、=0 时小数点被拒）", () => {
    expect(appendOutcomeAmountKey("1.2", "3", SIZE)).toBe("1.23");
    expect(appendOutcomeAmountKey("1.23", "4", SIZE)).toBeNull();
    expect(appendOutcomeAmountKey("1", ".", { basis: "size", szDecimals: 0 })).toBeNull();
  });
});

describe("addOutcomeAmountQuote —— 快捷金额", () => {
  it("金额档：在现有草稿上加报价金额", () => {
    expect(addOutcomeAmountQuote("", new BigNumber(10), VALUE)).toBe("10");
    expect(addOutcomeAmountQuote("5", new BigNumber(25), VALUE)).toBe("30");
    expect(addOutcomeAmountQuote("5.5", new BigNumber(10), VALUE)).toBe("15.5");
  });

  it("份额档：按限价折算份额并 floor 到 lot；无价时不可叠加", () => {
    expect(addOutcomeAmountQuote("", new BigNumber(10), { ...SIZE, price: "0.5" })).toBe("20");
    expect(addOutcomeAmountQuote("5", new BigNumber(10), { ...SIZE, price: "0.33" })).toBe("35.3");
    expect(addOutcomeAmountQuote("", new BigNumber(10), { ...SIZE, price: undefined })).toBeNull();
    expect(addOutcomeAmountQuote("", new BigNumber(10), { ...SIZE, price: "0" })).toBeNull();
  });
});

describe("maxOutcomeAmount", () => {
  it("金额档取可用报价（2 位截断）；份额档取可用份额（lot 截断）", () => {
    expect(
      maxOutcomeAmount({
        ...VALUE,
        maxQuote: new BigNumber("33.729"),
        maxShares: new BigNumber("12"),
      }),
    ).toBe("33.72");
    expect(
      maxOutcomeAmount({
        ...SIZE,
        maxQuote: new BigNumber("33.72"),
        maxShares: new BigNumber("12.349"),
      }),
    ).toBe("12.34");
  });

  it("为 0 回空串（空金额不可提交）", () => {
    expect(
      maxOutcomeAmount({ ...VALUE, maxQuote: new BigNumber(0), maxShares: new BigNumber(0) }),
    ).toBe("");
  });
});

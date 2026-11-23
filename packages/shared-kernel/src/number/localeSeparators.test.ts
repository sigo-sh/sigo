import { describe, expect, it } from "vitest";

import { localeSeparators } from "./localeSeparators";

describe("localeSeparators", () => {
  it("取当前 locale 的千分位与小数点", () => {
    expect(localeSeparators("en-US")).toEqual({ group: ",", decimal: "." });
    expect(localeSeparators("de-DE")).toEqual({ group: ".", decimal: "," });
  });

  it("引擎缺 formatToParts（iOS Hermes）时解析 format 结果", () => {
    const prototype = Intl.NumberFormat.prototype;
    const formatToParts = prototype.formatToParts;
    Reflect.deleteProperty(prototype, "formatToParts");
    try {
      expect(localeSeparators("en-US")).toEqual({ group: ",", decimal: "." });
      expect(localeSeparators("de-DE")).toEqual({ group: ".", decimal: "," });
    } finally {
      prototype.formatToParts = formatToParts;
    }
  });
});

import { describe, expect, it } from "vitest";

import { toTradingViewLocale } from "./index";

describe("toTradingViewLocale", () => {
  it.each([
    ["zh-CN", "zh"],
    ["zh-TW", "zh_TW"],
    ["id-ID", "id_ID"],
    ["ms-MY", "ms_MY"],
    ["fil-PH", "en"],
    ["unknown", "en"],
  ])("maps %s to %s", (locale, expected) => {
    expect(toTradingViewLocale(locale)).toBe(expected);
  });
});

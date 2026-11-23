import { describe, expect, it } from "vitest";

import { toGammaLocale } from "./gammaLocale";

describe("toGammaLocale", () => {
  it.each([
    ["zh-CN", "zh"],
    ["es-LA", "es"],
    ["id-ID", "id"],
    ["zh-TW", undefined],
    ["fil-PH", undefined],
    ["unknown", undefined],
  ])("maps %s to %s", (locale, expected) => {
    expect(toGammaLocale(locale)).toBe(expected);
  });
});

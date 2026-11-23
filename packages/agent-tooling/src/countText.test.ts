import { describe, expect, it } from "vitest";

import { countText } from "./countText";

describe("countText", () => {
  it('与 toLocaleString("en-US") 的整数写法逐字相同', () => {
    for (const value of [0, 7, 999, 1_000, 2_000, 16_000, 200_000, 1_234_567, 25 * 1024 * 1024])
      expect(countText(value)).toBe(value.toLocaleString("en-US"));
  });
});

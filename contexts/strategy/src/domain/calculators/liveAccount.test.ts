import { expect, it } from "vitest";

import { availableLiveUsdc } from "./liveAccount";

it("余额扣占用全程十进制，保守限制维护保证金后可用量并 clamp 非负", () => {
  expect(availableLiveUsdc("0.3", "0.1", null)).toBe("0.2");
  expect(availableLiveUsdc("0.3", "0.1", "0.19")).toBe("0.19");
  expect(availableLiveUsdc("0.3", "0.1", "0.29")).toBe("0.2");
  expect(availableLiveUsdc("0.1", "0.2", null)).toBe("0");
  expect(availableLiveUsdc("1003.142106", "0", null)).toBe("1003.142106");
});

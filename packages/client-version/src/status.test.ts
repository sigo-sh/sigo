import { describe, expect, it, vi } from "vitest";

import { createClientVersionStatus } from "./status";

describe("createClientVersionStatus", () => {
  it("只进不出：第一次 report 生效并通知，之后不再变", () => {
    const status = createClientVersionStatus();
    const listener = vi.fn();
    status.subscribe(listener);
    expect(status.snapshot()).toBeNull();
    const first = {
      error: "CLIENT_VERSION_UNSUPPORTED",
      platform: "ios",
      minVersion: "1.2.0",
    } as const;
    status.report(first);
    status.report({ ...first, minVersion: "9.9.9" });
    expect(status.snapshot()).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

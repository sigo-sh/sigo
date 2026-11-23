import { afterEach, describe, expect, it, vi } from "vitest";

import { systemOrderRecoveryScheduler } from "./SystemOrderRecoveryScheduler";

describe("systemOrderRecoveryScheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("status read 永不 settle 时在绝对 deadline 返回 deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const resultPromise = systemOrderRecoveryScheduler.runBeforeDeadline(
      10_250,
      () => new Promise<never>(() => undefined),
    );

    await vi.advanceTimersByTimeAsync(250);

    await expect(resultPromise).resolves.toEqual({ status: "deadline" });
  });

  it("operation 在 deadline 前完成时返回原值并清理 timer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000);

    await expect(
      systemOrderRecoveryScheduler.runBeforeDeadline(21_000, async () => "authority"),
    ).resolves.toEqual({ status: "completed", value: "authority" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("operation 同步抛错时拒绝并清理 timer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(30_000);

    await expect(
      systemOrderRecoveryScheduler.runBeforeDeadline(31_000, () => {
        throw new Error("reader failed before returning a promise");
      }),
    ).rejects.toThrow("reader failed before returning a promise");
    expect(vi.getTimerCount()).toBe(0);
  });
});

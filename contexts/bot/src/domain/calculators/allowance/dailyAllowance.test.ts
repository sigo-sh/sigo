import { describe, expect, it } from "vitest";

import type { EntitlementSnapshot } from "@sigla/agent-tooling";
import { hostedEntitlementOf } from "@sigla/model-access/server";

import { dailyAllowanceMicroUsdFor } from "./dailyAllowance";

const NOW = new Date("2026-11-04T12:00:00.000Z");

function snapshot(patch: Partial<EntitlementSnapshot> = {}): EntitlementSnapshot {
  return {
    planKey: "pro",
    accessUntil: "2026-12-01T00:00:00.000Z",
    version: 3,
    features: { "bot.platform_allowance_daily": 2_000_000, "bot.hosted_premium_model": 1 },
    ...patch,
  };
}

describe("dailyAllowanceMicroUsdFor", () => {
  const free = hostedEntitlementOf(null, NOW);
  const pro = hostedEntitlementOf(snapshot(), NOW);

  it("free：KV 覆盖 > 权益种子 > 代码缺省 100000", () => {
    expect(dailyAllowanceMicroUsdFor(free, "7")).toBe("7");
    expect(dailyAllowanceMicroUsdFor(free, null)).toBe("100000");
    expect(dailyAllowanceMicroUsdFor({ ...free, dailyAllowanceMicroUsd: "250000" }, null)).toBe(
      "250000",
    );
  });

  it("付费档：权益值，不受 KV 覆盖影响；权益没给 → 代码缺省", () => {
    expect(dailyAllowanceMicroUsdFor(pro, "7")).toBe("2000000");
    expect(dailyAllowanceMicroUsdFor({ ...pro, dailyAllowanceMicroUsd: null }, "7")).toBe("100000");
  });
});

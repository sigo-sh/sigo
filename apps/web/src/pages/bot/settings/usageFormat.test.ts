import { describe, expect, it } from "vitest";

import type { UsageBucket } from "@sigla/bot";
import { safeBN } from "@sigla/shared-kernel";

import { formatEstimatedUsd, formatTokensCompact, lastSevenDays, usageBars } from "./usageFormat";

const bucket = (day: string, input: number, output: number, botId = "a"): UsageBucket => ({
  day,
  botId,
  botName: botId,
  runs: 1,
  inputTokens: input,
  outputTokens: output,
  cachedTokens: 0,
  costEstimateUsd: "0",
  unpricedRuns: 0,
  compactions: 0,
  unpricedCompactions: 0,
  planRuns: 0,
  planAllowanceUsd: "0",
});

describe("usageFormat", () => {
  it("lastSevenDays 以 to 结尾、旧日在前，跨月正确", () => {
    expect(lastSevenDays("2026-11-02")).toEqual([
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
  });

  it("usageBars 同日多 bot 相加，最大日 100%，空日 0%", () => {
    const bars = usageBars(
      [
        bucket("2026-11-02", 600, 400),
        bucket("2026-11-02", 500, 500, "b"),
        bucket("2026-11-01", 500, 0),
      ],
      "2026-11-02",
    );
    expect(bars.at(-1)?.heightPct).toBe("100");
    expect(bars.at(-2)?.heightPct).toBe("25");
    expect(bars[0]?.heightPct).toBe("0");
  });

  it("formatTokensCompact", () => {
    expect(formatTokensCompact(safeBN(41_300))).toBe("41.3k");
    expect(formatTokensCompact(safeBN(950))).toBe("950");
  });

  it("formatEstimatedUsd：不足一分印 < $0.01，缺失印 --", () => {
    expect(formatEstimatedUsd(safeBN("0.004"))).toBe("< $0.01");
    expect(formatEstimatedUsd(undefined)).toBe("--");
    expect(formatEstimatedUsd(safeBN("0.071"))).toBe("≈ $0.07");
  });
});

import { describe, expect, it } from "vitest";

import { dailyBudgetSpendQuery, desktopIncidentQuery, redlineQueries } from "./analyticsQueries";

// SIG-172：查询串搬出 apps/bot 壳前后必须逐字一致（告警口径零变化）。下面的期望文本是搬迁前 apps/bot 的原文。

describe("Analytics Engine 查询串（逐字）", () => {
  it("dailyBudgetSpendQuery", () => {
    expect(dailyBudgetSpendQuery("sigla_bot_testnet", "hosted_spend")).toBe(
      `SELECT SUM(double1) AS spent_micro_usd
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= TODAY() AND blob1 = 'hosted_spend'`,
    );
    expect(dailyBudgetSpendQuery("d", "computer_spend")).toContain("blob1 = 'computer_spend'");
  });

  it("desktopIncidentQuery", () => {
    expect(desktopIncidentQuery("sigla_bot_testnet")).toBe(
      `SELECT blob3 AS code, SUM(double1) AS count
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= NOW() - INTERVAL '15' MINUTE AND blob1 = 'desktop_telemetry' AND blob2 = 'incident'
GROUP BY code`,
    );
  });

  it("redlineQueries", () => {
    expect(redlineQueries("sigla_bot_testnet")).toEqual({
      weightPerMinute: `SELECT blob3 AS colo, toStartOfInterval(timestamp, INTERVAL '1' MINUTE) AS minute, SUM(double1) AS weight
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= NOW() - INTERVAL '1' HOUR AND blob1 = 'hl_request'
GROUP BY colo, minute`,
      rateLimitedToday: `SELECT blob3 AS colo, COUNT(*) AS requests, SUM(double3) AS rate_limited
FROM events.analyticsEngine.sigla_bot_testnet
WHERE timestamp >= TODAY() AND blob1 = 'hl_request'
GROUP BY colo`,
    });
  });

  it("dataset 名非法一律拒绝", () => {
    for (const bad of ["x; DROP", "bad name", ""]) {
      expect(() => dailyBudgetSpendQuery(bad, "hosted_spend")).toThrow(
        "invalid metrics dataset name",
      );
      expect(() => desktopIncidentQuery(bad)).toThrow("invalid metrics dataset name");
      expect(() => redlineQueries(bad)).toThrow("invalid metrics dataset name");
    }
  });
});

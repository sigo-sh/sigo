import { describe, expect, it } from "vitest";

import { alertQueries } from "./analyticsQueries";

// SIG-172：查询串搬出 apps/strategy 壳前后必须逐字一致。期望文本是搬迁前原文。

describe("alertQueries（逐字）", () => {
  it("三条 SQL", () => {
    expect(alertQueries("sigla_strategy_mainnet")).toEqual({
      evaluations: `SELECT blob2 AS outcome, COUNT(*) AS n
FROM events.analyticsEngine.sigla_strategy_mainnet
WHERE timestamp >= NOW() - INTERVAL '1' HOUR AND blob1 = 'evaluation'
GROUP BY outcome`,
      evaluationBaseline: `SELECT blob2 AS outcome, COUNT(*) AS n
FROM events.analyticsEngine.sigla_strategy_mainnet
WHERE timestamp >= NOW() - INTERVAL '25' HOUR AND timestamp < NOW() - INTERVAL '1' HOUR AND blob1 = 'evaluation'
GROUP BY outcome`,
      sandboxWorkers: `SELECT COUNT(*) AS n
FROM events.analyticsEngine.sigla_strategy_mainnet
WHERE timestamp >= TODAY() AND blob1 = 'sandbox_worker'`,
    });
  });

  it("dataset 名非法拒绝", () => {
    expect(() => alertQueries("x; DROP")).toThrow("invalid metrics dataset name");
  });
});

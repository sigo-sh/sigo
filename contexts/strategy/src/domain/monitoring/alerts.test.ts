import { describe, expect, it } from "vitest";

import { TIMEFRAME_MS } from "../value-objects/timeframe";
import {
  collectionLag,
  DEFAULT_ALERT_CONFIG,
  evaluateStrategyAlerts,
  type StrategyAlertInput,
} from "./alerts";

// 策略脚本的告警判定（SIGLA-1886，spec §9）：每小时一轮，输入是过去一小时与此前 24 小时（基线）的求值计数、当天用到的沙箱 Worker
// 数与采集健康度，输出命中的告警。HL 权重逼近上限不在这里：strategy 往 Bot 的 dataset 写 `hl_request`，由 Bot 的红线 cron 合并判定
//（ADR-0231 §3）。

const M15 = TIMEFRAME_MS["15m"];
/** 2026-11-04 10:07 UTC：最近一根已收盘的 15m 是 09:45 那根（收在 10:00）。 */
const NOW = Date.UTC(2026, 10, 4, 10, 7);
const CLOSED_THROUGH = Date.UTC(2026, 10, 4, 10, 0);

const quiet: StrategyAlertInput = {
  evaluations: { lastHour: { total: 500, failed: 3 }, baseline: { total: 9000, failed: 40 } },
  sandboxWorkersToday: 120,
  collection: {
    laggingCoins: 0,
    maxLagBars: 0,
    maxLagMs: 0,
    reconcileMismatches: 0,
    streamDownMs: 0,
    predictedFundingFailures: 0,
  },
};

describe("collectionLag：15m 采集落后几根", () => {
  it("收录到最近一根已收盘的 = 0；还差刚收盘的那一根 = 1（采集正在跑，不算落后）；毫秒延迟按最旧的那个币", () => {
    expect(
      collectionLag(
        [
          { coin: "BTC", last: CLOSED_THROUGH - M15 },
          { coin: "ETH", last: CLOSED_THROUGH - 2 * M15 },
        ],
        NOW,
      ),
    ).toEqual({ laggingCoins: 0, maxLagBars: 1, maxLagMs: NOW - (CLOSED_THROUGH - M15) });
  });

  it("落后超过 1 根的币才算落后；报最多落后几根", () => {
    expect(
      collectionLag(
        [
          { coin: "BTC", last: CLOSED_THROUGH - M15 },
          { coin: "SOL", last: CLOSED_THROUGH - 3 * M15 },
          { coin: "DOGE", last: CLOSED_THROUGH - 9 * M15 },
        ],
        NOW,
      ),
    ).toEqual({ laggingCoins: 2, maxLagBars: 8, maxLagMs: NOW - (CLOSED_THROUGH - 8 * M15) });
  });

  it("没有在采的币：不落后", () => {
    expect(collectionLag([], NOW)).toEqual({ laggingCoins: 0, maxLagBars: 0, maxLagMs: 0 });
  });
});

describe("evaluateStrategyAlerts", () => {
  it("一切正常：没有告警", () => {
    expect(evaluateStrategyAlerts(quiet, DEFAULT_ALERT_CONFIG)).toEqual([]);
  });

  it("求值失败率突增：过去一小时够多次、失败占比达到阈值，且至少是此前 24 小时基线的 2 倍", () => {
    const spike = {
      lastHour: { total: 40, failed: 10 },
      baseline: { total: 900, failed: 45 },
    };
    expect(evaluateStrategyAlerts({ ...quiet, evaluations: spike }, DEFAULT_ALERT_CONFIG)).toEqual([
      {
        kind: "evaluation_failures",
        lastHour: { total: 40, failed: 10 },
        baseline: { total: 900, failed: 45 },
      },
    ]);
  });

  it("失败率一直这么高（不是突增）/ 次数太少：不报；基线次数太少时只看绝对阈值", () => {
    const steady = { lastHour: { total: 40, failed: 10 }, baseline: { total: 900, failed: 200 } };
    expect(evaluateStrategyAlerts({ ...quiet, evaluations: steady }, DEFAULT_ALERT_CONFIG)).toEqual(
      [],
    );
    const few = { lastHour: { total: 5, failed: 5 }, baseline: { total: 0, failed: 0 } };
    expect(evaluateStrategyAlerts({ ...quiet, evaluations: few }, DEFAULT_ALERT_CONFIG)).toEqual(
      [],
    );
    const fresh = { lastHour: { total: 30, failed: 9 }, baseline: { total: 10, failed: 0 } };
    expect(
      evaluateStrategyAlerts({ ...quiet, evaluations: fresh }, DEFAULT_ALERT_CONFIG),
    ).toMatchObject([{ kind: "evaluation_failures" }]);
  });

  it("当天用到的沙箱 Worker 数超过预算", () => {
    expect(
      evaluateStrategyAlerts(
        { ...quiet, sandboxWorkersToday: 2001 },
        { ...DEFAULT_ALERT_CONFIG, sandboxWorkersPerDay: 2000 },
      ),
    ).toEqual([{ kind: "sandbox_workers_over_budget", count: 2001, budget: 2000 }]);
  });

  it("采集：落后、对账不一致各报一条；不采集的环境（collection = null）不判", () => {
    expect(
      evaluateStrategyAlerts(
        {
          ...quiet,
          collection: {
            laggingCoins: 3,
            maxLagBars: 4,
            maxLagMs: 4_500_000,
            reconcileMismatches: 2,
            streamDownMs: 0,
            predictedFundingFailures: 0,
          },
        },
        DEFAULT_ALERT_CONFIG,
      ),
    ).toEqual([
      { kind: "collection_lagging", laggingCoins: 3, maxLagBars: 4 },
      { kind: "reconcile_mismatch", count: 2 },
    ]);
    expect(evaluateStrategyAlerts({ ...quiet, collection: null }, DEFAULT_ALERT_CONFIG)).toEqual(
      [],
    );
  });

  it("行情流这一小时里断开超过一根 15m（SIGLA-2268）：报一条（期间 15m 回退 REST）；没超过不报", () => {
    const down = (streamDownMs: number) =>
      evaluateStrategyAlerts(
        { ...quiet, collection: { ...quiet.collection!, streamDownMs } },
        DEFAULT_ALERT_CONFIG,
      );
    expect(down(20 * 60_000)).toEqual([{ kind: "stream_down", downMinutes: 20 }]);
    expect(down(M15)).toEqual([]);
  });
});

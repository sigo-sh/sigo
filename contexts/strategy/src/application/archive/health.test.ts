import { describe, expect, it } from "vitest";

import { collectionHealth } from "./health";
import type { ArchiveEvent, CollectorStateRepository } from "./ports";

// 采集健康度（SIGLA-1886）：在采币的 15m 进度 → 落后情况；采集 DO 记下的最近一小时事件 → 对账不一致计数。

const M15 = 15 * 60_000;
const NOW = Date.UTC(2026, 10, 4, 10, 7);
const CLOSED_THROUGH = Date.UTC(2026, 10, 4, 10, 0);
const HOUR = 60 * 60_000;

function event(kind: ArchiveEvent["kind"], at: number): ArchiveEvent {
  return { at, kind, coin: "BTC", interval: "1h", detail: {} };
}

function state(
  progress: Record<string, number | null>,
  events: readonly ArchiveEvent[],
): Pick<CollectorStateRepository, "activeCoins" | "series" | "recentEvents"> {
  return {
    activeCoins: () => Object.keys(progress),
    series: (coin, id) => {
      const last = progress[coin];
      if (id.kind !== "candles" || id.interval !== "15m" || last == null) return null;
      return { first: 0, last, continuousSince: 0 };
    },
    recentEvents: () => [...events],
  };
}

describe("collectionHealth", () => {
  it("落后按在采币的 15m 进度算（还没抓过的新币不算）；只数最近一小时的对账不一致", () => {
    const health = collectionHealth(
      state({ BTC: CLOSED_THROUGH - M15, SOL: CLOSED_THROUGH - 4 * M15, NEW: null }, [
        event("reconcile_mismatch", NOW - 10 * 60_000),
        event("reconcile_mismatch", NOW - 2 * HOUR),
        event("gap_unrecoverable", NOW - 30 * 60_000),
        event("collect_failed", NOW - 5 * 60_000),
      ]),
      NOW,
    );
    expect(health).toEqual({
      laggingCoins: 1,
      maxLagBars: 3,
      maxLagMs: NOW - (CLOSED_THROUGH - 3 * M15),
      reconcileMismatches: 1,
      streamDownMs: 0,
      predictedFundingFailures: 0,
    });
  });

  it("行情流（SIGLA-2268）：正在断的算到现在；一小时内已恢复的那次也算（两次检查之间断了又好不漏报）；连着为 0", () => {
    const quiet = state({ BTC: CLOSED_THROUGH - M15 }, []);
    const health = (stream: Parameters<typeof collectionHealth>[2]) =>
      collectionHealth(quiet, NOW, stream).streamDownMs;
    expect(health({ downSince: NOW - 20 * 60_000, lastOutage: null })).toBe(20 * 60_000);
    expect(
      health({
        downSince: null,
        lastOutage: { from: NOW - 50 * 60_000, to: NOW - 25 * 60_000 },
      }),
    ).toBe(25 * 60_000);
    // 一小时前就恢复了的不算
    expect(
      health({
        downSince: null,
        lastOutage: { from: NOW - 2 * HOUR, to: NOW - HOUR - 1 },
      }),
    ).toBe(0);
    expect(health({ downSince: null, lastOutage: null })).toBe(0);
  });
});

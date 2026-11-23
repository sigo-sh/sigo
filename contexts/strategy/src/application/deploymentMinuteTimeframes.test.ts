import { describe, expect, it } from "vitest";

import type { DeploymentEvent } from "../domain/entities/deployment";
import type { ClosedTrade } from "../domain/ledger/records";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import {
  countingSandbox,
  createDeploymentHarness,
  MINUTE_START,
} from "./__fixtures__/deploymentHarness";
import { backtestDetails, createBacktestRunner } from "./backtests";
import { deploymentView } from "./deployments";

// 判断周期 5m / 1m 的模拟部署（SIG-206，spec §14.7）：alarm 按 1m / 5m 收盘推进。1m 归档按 UTC 小时封存，正在走的那一小时由
// 采集 DO 的缓冲接上（替身：收盘满 5 秒的样例 1m）；5m 由齐全的五根 1m 聚合；1m 不报盘中监视。样例是 HL mainnet BTC
// 2026-11-17 的原生 1m，06:00:30 启动。

const M1 = TIMEFRAME_MS["1m"];
const M5 = TIMEFRAME_MS["5m"];
const DAY = Date.UTC(2026, 10, 17);
const SIX = DAY + 6 * TIMEFRAME_MS["1h"];

/** 第 k 根交易的 K 线（k = 1 是 06:00 开盘那根）收盘之后 10 秒。 */
const afterMinuteClose = (interval: "1m" | "5m", k: number) =>
  SIX + k * TIMEFRAME_MS[interval] + 10_000;

/** 启动后第 1 根交易根开多、第 3 根平掉（`warm` = 预热的根数）。 */
const countingMinuteSource = (warm: number, extra = "") =>
  [
    "state.n = (typeof state.n === 'number' ? state.n : 0) + 1;",
    `const n = state.n - ${warm};`,
    "if (n === 1) strategy.entry('L', 'long', { qty: 50, reason: 'first bar' });",
    "if (n === 3) strategy.close('L');",
    extra,
  ].join("\n");

function trades(events: readonly DeploymentEvent[]): ClosedTrade[] {
  return events.flatMap((event) => (event.kind === "trade" ? [event.trade] : []));
}

describe("1m 模拟部署", () => {
  it("启动：归档里 06:00 前的 360 根 1m 预热，下一次推进在 06:01 收盘后 10 秒", async () => {
    const { sandbox, calls } = countingSandbox();
    const harness = createDeploymentHarness({ interval: "1m", sandbox });
    const deployment = await harness.start(countingMinuteSource(360));
    expect(deployment).toMatchObject({
      status: "running",
      startedAt: MINUTE_START,
      cursor: SIX - M1,
      nextRunAt: afterMinuteClose("1m", 1),
      config: { coin: "BTC", interval: "1m" },
    });
    expect(calls).toEqual({ warmup: 1, step: 0 });
  });

  it.each(["1m", "5m"] as const)(
    "%s 封存落后时拒绝启动，缓冲接上后可启动，每次只读一次近期 1m",
    async (interval) => {
      const harness = createDeploymentHarness({ interval });
      const request = {
        versionId: harness.version("state.n = 1;"),
        runConfigId: harness.runConfigId,
      };
      harness.at(afterMinuteClose(interval, interval === "1m" ? 5 : 2));
      harness.recentMinutes!.enabled = false;
      expect(await harness.runner.start(request)).toEqual({
        ok: false,
        error: "no_market_data",
        detail: "Market data is behind. Try again in a moment.",
        archiveStale: true,
      });
      expect(harness.recentMinutes!.calls).toEqual([SIX]);
      harness.recentMinutes!.enabled = true;
      expect(await harness.runner.start(request)).toMatchObject({
        ok: true,
        deployment: { cursor: SIX + (interval === "1m" ? 4 * M1 : M5) },
      });
      expect(harness.recentMinutes!.calls).toEqual([SIX, SIX]);
    },
  );

  it("每分钟推进一根：06:00 那一小时还没封存进归档，由采集缓冲接上刚收盘的那根；开仓按下一分钟开盘价成交", async () => {
    const { sandbox, calls } = countingSandbox();
    const harness = createDeploymentHarness({ interval: "1m", sandbox });
    const deployment = await harness.start(countingMinuteSource(360));
    for (let k = 1; k <= 4; k += 1) await harness.advanceTo(afterMinuteClose("1m", k));

    const view = deploymentView(harness.deps, deployment.id)!;
    expect(view.deployment).toMatchObject({
      cursor: SIX + 3 * M1,
      nextRunAt: afterMinuteClose("1m", 5),
    });
    // 一分钟进一次沙箱
    expect(calls.step).toBe(4);
    const [trade] = trades(view.events);
    expect(trade).toMatchObject({ entryTime: SIX + M1, exitTime: SIX + 3 * M1 });
    // 归档只封存到 06:00：每次推进都向缓冲要 06:00 之后的
    expect(new Set(harness.recentMinutes!.calls)).toEqual(new Set([SIX]));
  });

  it("缓冲拿不到（采集 DO 不可用）：只按已封存的归档，06:00 这一小时封存前不推进，30 秒后再看", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(countingMinuteSource(360));
    harness.recentMinutes!.enabled = false;
    await harness.advanceTo(afterMinuteClose("1m", 1));
    expect(harness.deps.deployments.get(deployment.id)).toMatchObject({
      cursor: SIX - M1,
      nextRunAt: afterMinuteClose("1m", 1) + 30_000,
    });
    // 07:00 封存后一次补跑完这一小时
    harness.recentMinutes!.enabled = true;
    await harness.advanceTo(SIX + TIMEFRAME_MS["1h"] + 10_000);
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX + 59 * M1);
  });

  it("缓冲里接不上归档末端（中间缺了几分钟）：不跨过去，等那一小时封存进归档再推进", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(countingMinuteSource(360));
    harness.recentMinutes!.missingBefore = SIX + 2 * M1;
    await harness.advanceTo(afterMinuteClose("1m", 3));
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX - M1);
    await harness.advanceTo(SIX + TIMEFRAME_MS["1h"] + 10_000);
    const view = deploymentView(harness.deps, deployment.id)!;
    expect(view.deployment.cursor).toBe(SIX + 59 * M1);
    // 06:00 那根照常求值、06:01 开盘成交
    expect(trades(view.events)[0]).toMatchObject({ entryTime: SIX + M1 });
  });

  it("尾巴中间缺 06:02：超过 5 分钟记等待，等满 15 分钟后记跳过并推进", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(countingMinuteSource(360));
    harness.recentMinutes!.missing.add(SIX + 2 * M1);
    for (let k = 1; k <= 6; k += 1) await harness.advanceTo(afterMinuteClose("1m", k));
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX + M1);
    expect(harness.deps.deployments.eventsOfKind(deployment.id, "bars_missing")).toEqual([]);

    const delayedAt = afterMinuteClose("1m", 7);
    await harness.advanceTo(delayedAt);
    // 06:03 收盘满 15 分钟：按缺失处理
    await harness.advanceTo(SIX + 18 * M1 + 10_000);
    expect(harness.deps.deployments.eventsOfKind(deployment.id, "bars_missing")).toEqual([
      {
        kind: "bars_missing",
        waiting: true,
        time: delayedAt,
        from: SIX + 2 * M1,
        to: SIX + 3 * M1,
      },
      { kind: "bars_missing", time: SIX + 18 * M1 + 10_000, from: SIX + 2 * M1, to: SIX + 3 * M1 },
    ]);
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX + 17 * M1);
  });

  it("断续补根时 15 分钟内不追加等待，之后新的缺根可以再记", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start("state.n = 1;");
    const recent = harness.recentMinutes!;
    const events = () => harness.deps.deployments.eventsOfKind(deployment.id, "bars_missing");

    recent.enabled = false;
    await harness.advanceTo(afterMinuteClose("1m", 5));
    expect(events()).toMatchObject([{ waiting: true, from: SIX }]);

    recent.enabled = true;
    recent.missing.add(SIX + M1);
    await harness.advanceTo(afterMinuteClose("1m", 6));
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX);
    await harness.advanceTo(afterMinuteClose("1m", 7));
    expect(events()).toMatchObject([{ waiting: true, from: SIX }]);

    recent.missing.clear();
    await harness.advanceTo(afterMinuteClose("1m", 8));
    recent.enabled = false;
    await harness.advanceTo(afterMinuteClose("1m", 20));
    expect(events()).toMatchObject([
      { waiting: true, from: SIX },
      { waiting: true, from: SIX + 8 * M1 },
    ]);
  });

  it("暂停的部署等不到主 K 线也不记等待事件", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start("state.n = 1;");
    await harness.runner.pause(deployment.id);
    harness.recentMinutes!.enabled = false;
    await harness.advanceTo(afterMinuteClose("1m", 7));
    expect(harness.deps.deployments.get(deployment.id)?.status).toBe("paused");
    expect(harness.deps.deployments.eventsOfKind(deployment.id, "bars_missing")).toEqual([]);
  });

  it("归档还没有这个币的 1m（staging 现状）、采集断了 4 小时才恢复：尾巴接不上游标，等够之后记 bars_missing 跨过去，接着推进", async () => {
    const harness = createDeploymentHarness({ interval: "1m", minuteArchive: "none" });
    harness.recentMinutes!.windowMs = 3 * TIMEFRAME_MS["1h"];
    const source =
      "if (close.at(0) > open.at(0)) strategy.entry('L', 'long', { qty: 50 }); else strategy.close('L');";
    const deployment = await harness.start(source);
    expect(deployment.cursor).toBe(SIX - M1);

    harness.recentMinutes!.enabled = false;
    await harness.advanceTo(afterMinuteClose("1m", 1));
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX - M1);

    // 4 小时后恢复：缓冲只给最近 3 小时（07:00 起），06:00–06:59 再也拿不到
    harness.recentMinutes!.enabled = true;
    const back = SIX + 4 * TIMEFRAME_MS["1h"] + 10_000;
    await harness.advanceTo(back);
    expect(harness.deps.deployments.eventsOfKind(deployment.id, "bars_missing")).toEqual([
      { kind: "bars_missing", time: back, from: SIX, to: SIX + TIMEFRAME_MS["1h"] },
    ]);
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(
      SIX + 4 * TIMEFRAME_MS["1h"] - M1,
    );
  });

  it("手动停止：按部署自己那条 1m 里推进到的那根之后最近收盘的一根平仓（不按 15m）；拿不到 1m 就用部署最近一根的收盘价", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(countingMinuteSource(360));
    for (let k = 1; k <= 3; k += 1) await harness.advanceTo(afterMinuteClose("1m", k));
    harness.at(SIX + 5 * M1 + 30_000);
    const [minute0604] = await harness.recentMinutes!.recentMinutes("BTC", SIX + 4 * M1);
    const stopped = await harness.runner.stop(deployment.id);
    if (!stopped.ok) throw new Error(JSON.stringify(stopped));
    const [exit] = trades(
      harness.deps.deployments
        .storedEventsOfKinds(deployment.id, ["trade"])
        .map(({ event }) => event),
    );
    expect(Number(exit?.exitPrice)).toBe(Number(minute0604?.close));

    const fallback = createDeploymentHarness({ interval: "1m" });
    const other = await fallback.start(countingMinuteSource(360));
    for (let k = 1; k <= 3; k += 1) await fallback.advanceTo(afterMinuteClose("1m", k));
    fallback.recentMinutes!.enabled = false;
    fallback.at(SIX + 5 * M1 + 30_000);
    const closedOnOwn = await fallback.runner.stop(other.id);
    if (!closedOnOwn.ok) throw new Error(JSON.stringify(closedOnOwn));
    const [own] = trades(
      fallback.deps.deployments.storedEventsOfKinds(other.id, ["trade"]).map(({ event }) => event),
    );
    expect(Number(own?.exitPrice)).toBe(Number(fallback.deps.deployments.get(other.id)?.lastClose));
  });

  it("不指定周期的 K 线观察点跟着部署走 1m：正在走的那一小时还没封存，也从采集缓冲拿到刚收盘的那根（SIG-200 × SIG-206）", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(
      [
        'const c = candle("close", "BTC", null, 0);',
        "state.n = (typeof state.n === 'number' ? state.n : 0) + 1;",
        "const n = state.n - 360;",
        "if (n === 1 && c === close.at(0)) strategy.entry('L', 'long', { qty: 50 });",
        "if (n === 3) strategy.close('L');",
      ].join("\n"),
    );
    for (let k = 1; k <= 4; k += 1) await harness.advanceTo(afterMinuteClose("1m", k));
    const view = deploymentView(harness.deps, deployment.id)!;
    expect(view.deployment.cursor).toBe(SIX + 3 * M1);
    expect(trades(view.events)[0]).toMatchObject({ entryTime: SIX + M1, exitTime: SIX + 3 * M1 });
  });

  it("整点那根要等资金费：没收录就等，收录了再推进（同 15m 以上周期的口径）", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(countingMinuteSource(360));
    // 06:00 那根的时段里有 06:00 的整点资金费
    await harness.advanceTo(afterMinuteClose("1m", 1), SIX);
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX - M1);
    await harness.advanceTo(afterMinuteClose("1m", 1) + 30_000, SIX + 1_000);
    expect(harness.deps.deployments.get(deployment.id)?.cursor).toBe(SIX);
  });

  it("不报盘中监视：一根就是一分钟，离场单与强平在收盘那一步按这根高低价判", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    const deployment = await harness.start(
      countingMinuteSource(360, "if (n === 1) strategy.exit('SL', 'L', { stop: 1000 });"),
    );
    await harness.advanceTo(afterMinuteClose("1m", 1));
    await harness.advanceTo(afterMinuteClose("1m", 2));
    expect(deploymentView(harness.deps, deployment.id)?.account.position).not.toBeNull();
    expect(harness.reports.at(-1)).toEqual({ coins: ["BTC"], watches: [] });
  });

  it("逐分钟推进的成交与同一段 1m 回测逐字节相同（同一份 1m、同一个引擎）", async () => {
    const harness = createDeploymentHarness({ interval: "1m" });
    // 只看本根：预热的历史不影响判断
    const source = [
      "if (close.at(0) > open.at(0)) strategy.entry('L', 'long', { qty: 50 });",
      "else strategy.close('L');",
    ].join("\n");
    const deployment = await harness.start(source, { capital: "50000" });
    const end = SIX + 30 * M1;
    for (let at = afterMinuteClose("1m", 1); at <= end + 10_000; at += M1) {
      await harness.advanceTo(at);
    }
    const deployed = trades(
      harness.deps.deployments
        .storedEventsOfKinds(deployment.id, ["trade"])
        .map(({ event }) => event),
    );
    expect(deployed.length).toBeGreaterThan(2);

    const deps = {
      ...harness.deps,
      detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()),
    };
    harness.publish(SIX + TIMEFRAME_MS["1h"]);
    const run = createBacktestRunner(deps);
    const result = await run({
      versionId: deployment.versionId,
      runConfigId: harness.runConfigId,
      from: SIX,
      to: end,
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    const details = await backtestDetails(deps, result.backtest.id);
    if (!details.ok) throw new Error(details.error);
    const closedInWindow = details.details.trades.filter((trade) => trade.exitTime < end);
    expect(deployed).toEqual(closedInWindow);
  });
});

describe("5m 模拟部署", () => {
  it("按 5m 收盘推进，K 线由齐全的五根 1m 聚合；照报盘中监视", async () => {
    const { sandbox, calls } = countingSandbox();
    const harness = createDeploymentHarness({ interval: "5m", sandbox });
    const deployment = await harness.start(
      countingMinuteSource(72, "if (n === 1) strategy.exit('SL', 'L', { stop: 1000 });"),
    );
    expect(deployment).toMatchObject({
      cursor: SIX - M5,
      nextRunAt: afterMinuteClose("5m", 1),
    });
    // 06:05 收盘之前（只到 06:03）推进不了
    await harness.advanceTo(SIX + 4 * M1 + 10_000);
    expect(calls.step).toBe(0);
    await harness.advanceTo(afterMinuteClose("5m", 1));
    await harness.advanceTo(afterMinuteClose("5m", 2));
    expect(calls.step).toBe(2);

    const view = deploymentView(harness.deps, deployment.id)!;
    expect(view.deployment.cursor).toBe(SIX + M5);
    const fills = view.events.flatMap((event) => (event.kind === "fill" ? [event.fill] : []));
    // 06:00 那根收盘开多 → 06:05 那根开盘成交；正在走的是 06:10 那根，盘中按 1m 盯它
    expect(fills).toEqual([expect.objectContaining({ time: SIX + M5 })]);
    expect(harness.reports.at(-1)?.watches).toEqual([
      expect.objectContaining({
        deploymentId: deployment.id,
        from: SIX + 2 * M5,
        to: SIX + 3 * M5,
      }),
    ]);
  });
});

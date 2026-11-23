import { describe, expect, it } from "vitest";

import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { liveStartSetup } from "./__fixtures__/liveDeploymentHarness";

// 判断周期 1m 的实盘部署（SIG-206，spec §14.7）：按 1m 收盘推进，开仓排队（SIGLA-2342）与 Bot 每分钟 action 上限照常生效。
// 1m 下额度腾出来（60 秒窗口）时下一根已经收盘：这一笔按「不补跑」放弃，下一根重新求值。样例是 HL mainnet BTC 2026-11-17 的
// 原生 1m，06:00:30 启动（预热 360 根）；fake Bot + fake HL 账户。

const M1 = TIMEFRAME_MS["1m"];
const SIX = Date.UTC(2026, 10, 17, 6);
/** 第 k 根交易根（06:00 开盘那根是第 1 根）收盘之后 10 秒。 */
const afterClose = (k: number) => SIX + k * M1 + 10_000;

/** 第 1 根交易根挂一张限价开仓单（挂着不成交，不产生离场单）。 */
const ENTRY_ON_FIRST_BAR = [
  "state.n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "const n = state.n - 360;",
  "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 1000 });",
].join("\n");

/** 起一个 1m 实盘部署，再复制出 `siblings` 个同所有者的；返回按推进顺序排好的 id。 */
async function startMinuteLive(siblings: number) {
  const h = liveStartSetup({ interval: "1m" });
  const versionId = h.version(ENTRY_ON_FIRST_BAR);
  h.backtest({ versionId });
  const started = await h.runner.startLive(
    { ...h.request, versionId, maxDrawdownPct: "90" },
    "mobile",
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  const deployment = h.deps.deployments.get(started.deployment.id)!;
  const snapshot = h.deps.deployments.snapshot(deployment.id)!;
  for (let i = 0; i < siblings; i += 1)
    h.deps.deployments.insert({ ...deployment, id: crypto.randomUUID() }, snapshot);
  h.gateway.requests.length = 0;
  h.gateway.outcome = { status: "resting", cloid: "c", oid: 5 };
  const ids = h.deps.deployments.listActive().map((item) => item.id);
  const advanceTo = async (time: number) => {
    h.at(time);
    h.publish(time);
    await h.runner.advance();
  };
  const submitted = () => h.gateway.requests.map(({ request }) => request.deploymentId);
  return { h, ids, advanceTo, submitted };
}

describe("1m 实盘：按分钟收盘推进，开仓排队与 Bot 每分钟额度照常", () => {
  it("额度够：同一分钟收盘的两个部署都在收盘后 10 秒发出，下一次推进在下一分钟收盘后", async () => {
    const { h, ids, advanceTo, submitted } = await startMinuteLive(1);
    h.gateway.state.policy.perMinuteActionLimit = 2;
    expect(h.deps.deployments.get(ids[0]!)!.nextRunAt).toBe(afterClose(1));

    await advanceTo(afterClose(1));

    expect(submitted()).toEqual(ids);
    for (const id of ids) {
      expect(h.deps.deployments.get(id)).toMatchObject({ cursor: SIX, nextRunAt: afterClose(2) });
    }
  });

  it("额度满：第二个顺延（记事件、不算被拒）；腾出来时下一根已收盘，这一笔放弃不补发，下一根照常求值", async () => {
    const { h, ids, advanceTo, submitted } = await startMinuteLive(1);
    const [first, second] = ids;
    h.gateway.state.policy.perMinuteActionLimit = 1;

    await advanceTo(afterClose(1));

    expect(submitted()).toEqual([first]);
    const until = afterClose(1) + 61_000;
    expect(h.deps.deployments.get(second!)!.nextRunAt).toBe(until);
    expect(h.deps.deployments.eventsOfKind(second!, "live_deferred")).toEqual([
      { kind: "live_deferred", time: SIX + M1, intentId: "L", until },
    ]);
    expect(h.deps.deployments.snapshot(second!)!.live!.rejections ?? 0).toBe(0);

    // 06:02:11：06:01 那根也收盘了。顺延的那笔（06:00 那根的信号）放弃，不补发；接着推进 06:01 那根
    await advanceTo(until);

    expect(submitted()).toEqual([first]);
    expect(h.deps.deployments.eventsOfKind(second!, "live_skipped")).toEqual([
      { kind: "live_skipped", time: SIX + M1, intentId: "L", reason: "entry_aborted" },
    ]);
    expect(h.deps.deployments.eventsOfKind(second!, "stale_pending_bar")).toHaveLength(1);
    expect(h.deps.deployments.get(second!)).toMatchObject({
      status: "running",
      cursor: SIX + M1,
      nextRunAt: afterClose(3),
    });
    expect(h.deps.deployments.snapshot(second!)!.live!.pending).toBeNull();
    expect(h.notices.map((notice) => notice.kind)).not.toContain("rejected_signal");
  });

  it("近期 1m 中间缺一根：超过 5 分钟记等待，等满 15 分钟后记跳过并推进", async () => {
    const { h, ids, advanceTo } = await startMinuteLive(0);
    const [id] = ids;
    h.recentMinutes!.missing.add(SIX + 2 * M1);
    for (let k = 1; k <= 7; k += 1) await advanceTo(afterClose(k));
    expect(h.deps.deployments.get(id!)?.cursor).toBe(SIX + M1);

    await advanceTo(SIX + 18 * M1 + 10_000);
    expect(h.deps.deployments.eventsOfKind(id!, "bars_missing")).toEqual([
      {
        kind: "bars_missing",
        waiting: true,
        time: afterClose(7),
        from: SIX + 2 * M1,
        to: SIX + 3 * M1,
      },
      { kind: "bars_missing", time: SIX + 18 * M1 + 10_000, from: SIX + 2 * M1, to: SIX + 3 * M1 },
    ]);
    expect(h.deps.deployments.get(id!)).toMatchObject({ status: "running", cursor: SIX + 17 * M1 });
  });
});

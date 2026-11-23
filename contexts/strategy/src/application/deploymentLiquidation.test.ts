import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { StrategyPushIntentSchema } from "@sigla/notifications/contract";

import { strategyPushIntent } from "../domain/deployment/notices";
import { ledgerCosts } from "../domain/engine/session";
import { SimulatedAccount } from "../domain/ledger/account";
import { RunConfigSchema } from "../domain/value-objects/runConfig";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
} from "./__fixtures__/deploymentHarness";
import { deploymentEquity, deploymentEvents, deploymentView, listDeployments } from "./deployments";

const M1 = 60_000;
const bar = (k: number) => LAST_WARM_BAR + k * H4;
const SOURCE =
  "state.runs = (typeof state.runs === 'number' ? state.runs : 0) + 1; strategy.entry('next', 'short');";

/** 真 SQLite + 样例归档，固定一个逐仓仓位与未成交意图，覆盖部署生命周期边界。 */
async function held(price: string, keepPending = false) {
  const harness = createDeploymentHarness();
  const started = await harness.start(SOURCE, { capital: "10000", maxDrawdownPct: "1" });
  await harness.advanceTo(afterClose(1));
  const deployment = harness.deps.deployments.get(started.id);
  const snapshot = harness.deps.deployments.snapshot(started.id);
  const market = await harness.deps.archive.market("BTC");
  if (deployment === null || snapshot === null || market === null) throw new Error("no deployment");
  const config = RunConfigSchema.parse({ ...deployment.config, leverage: 5 });
  const account = new SimulatedAccount(new BigNumber("10000"), market.value, ledgerCosts(config));
  account.executeMarket(
    {
      kind: "entry",
      id: "L",
      direction: "long",
      qty: 100,
      qtyType: "percent_of_equity",
      limit: null,
      reason: null,
    },
    new BigNumber(price),
    bar(1),
  );
  account.place(
    {
      kind: "entry",
      id: "limit",
      direction: "short",
      qty: 100,
      qtyType: "percent_of_equity",
      limit: 85000,
      reason: null,
    },
    new BigNumber(price),
  );
  const seeded = {
    ...snapshot,
    ledger: account.snapshot(),
    pending: keepPending ? snapshot.pending : [],
  };
  harness.deps.deployments.save(
    { ...deployment, config, peakEquity: "10000", lastClose: price },
    { snapshot: seeded, events: [], equity: null },
  );
  return { harness, deploymentId: started.id, signal: seeded.signal };
}

function expectStopped(
  harness: Awaited<ReturnType<typeof held>>["harness"],
  id: string,
  time: number,
  cash: string,
) {
  const view = deploymentView(harness.deps, id);
  expect(view?.deployment).toMatchObject({
    status: "stopped",
    stopReason: "liquidated",
    stoppedAt: time,
    nextRunAt: null,
    pauseReason: null,
  });
  expect(view?.account).toMatchObject({ cash, equity: cash, position: null });
  expect(harness.deps.deployments.snapshot(id)).toMatchObject({
    pending: [],
    ledger: { position: null, limitEntries: [], exits: [], armed: [] },
  });
  expect(harness.deps.deployments.listActive()).toEqual([]);
  expect(
    listDeployments(harness.deps, { status: "stopped", limit: 10 }).items[0]?.deployment.stopReason,
  ).toBe("liquidated");
  expect(deploymentEvents(harness.deps, id, { kind: ["stopped"], limit: 10 })?.items).toMatchObject(
    [{ kind: "stopped", reason: "liquidated", time }],
  );
  expect(deploymentEquity(harness.deps, id)?.at(-1)).toMatchObject({ time, equity: cash });
  expect(harness.notices).toContainEqual(
    expect.objectContaining({ kind: "stopped_liquidated", deploymentId: id, time }),
  );
  return view;
}

describe("模拟部署被强平即停止（SIGLA-2037）", () => {
  it.each(["running", "paused"])(
    "%s 收盘推进盘中强平：停止优先于回撤，限价入场与收盘求值作废",
    async (status) => {
      // 105000 @5x 的强平价约 85116，位于样例第 2 根 open=85296 与 low=84649 之间。
      const { harness, deploymentId, signal } = await held("105000");
      if (status === "paused") await harness.runner.pause(deploymentId);
      await harness.advanceTo(afterClose(2));
      const view = expectStopped(harness, deploymentId, bar(2), "8000.17");
      expect(view?.events.filter((event) => event.kind === "trade")).toHaveLength(1);
      expect(
        view?.events.filter((event) => event.kind === "fill").map((event) => event.fill.action),
      ).toEqual(["close"]);
      expect(harness.deps.deployments.snapshot(deploymentId)?.signal).toEqual(signal);
      expect(harness.reports.at(-1)).toEqual({ coins: [], watches: [] });
      const events = view?.events;
      await harness.advanceTo(afterClose(4));
      expect(deploymentView(harness.deps, deploymentId)?.events).toEqual(events);
      expect(await harness.runner.resume(deploymentId)).toEqual({
        ok: false,
        error: "deployment_stopped",
      });
    },
  );

  it("开盘跳空先强平：待成交反手不执行，剩余现金保留", async () => {
    const { harness, deploymentId, signal } = await held("200000", true);
    expect(harness.deps.deployments.snapshot(deploymentId)?.pending).toHaveLength(1);
    await harness.advanceTo(afterClose(2));
    const view = expectStopped(harness, deploymentId, bar(2), "8000");
    expect(view?.events.filter((event) => event.kind === "fill")).toMatchObject([
      { fill: { action: "close", trigger: "liquidation" } },
    ]);
    expect(harness.deps.deployments.snapshot(deploymentId)?.signal).toEqual(signal);
  });

  it.each([false, true])("1m 强平立即停止并落库，开盘跳空=%s；静音不压停止通知", async (gap) => {
    const { harness, deploymentId, signal } = await held("100", gap);
    await harness.runner.mute(deploymentId, true);
    const time = bar(2) + (gap ? 0 : M1);
    const minutes = gap
      ? [{ time, open: "50", high: "50", low: "50", close: "50", volume: "1" }]
      : [
          { time: bar(2), open: "100", high: "101", low: "99", close: "100", volume: "1" },
          { time, open: "100", high: "101", low: "50", close: "90", volume: "1" },
        ];
    harness.at(time + M1 + 2000);
    const request = { watches: [{ deploymentId, from: bar(2) }], minutes: { BTC: minutes } };
    expect(await harness.runner.intrabar(request)).toEqual({
      resolved: [{ deploymentId, from: bar(2), band: null }],
    });
    const view = expectStopped(harness, deploymentId, time, "8000");
    expect(harness.notices.map((notice) => notice.kind)).toEqual(["stopped_liquidated"]);
    const notice = harness.notices[0];
    if (notice === undefined) throw new Error("no notice");
    const intent = strategyPushIntent("00000000-0000-4000-8000-000000000001", notice, time);
    expect(StrategyPushIntentSchema.parse(intent).notice).toBe("stopped_liquidated");
    expect(harness.deps.deployments.snapshot(deploymentId)?.signal).toEqual(signal);
    expect(view?.events.filter((event) => event.kind === "fill")).toMatchObject([
      { fill: { action: "close", trigger: "liquidation" } },
    ]);
    expect(harness.reports.at(-1)).toEqual({ coins: [], watches: [] });
    await harness.runner.intrabar(request);
    await harness.advanceTo(afterClose(3));
    expect(deploymentView(harness.deps, deploymentId)?.events).toEqual(view?.events);
    expect(harness.notices).toHaveLength(1);
  });
});

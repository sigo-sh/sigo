import { describe, expect, it } from "vitest";

import type { ArchiveCandle } from "../domain/value-objects/marketData";
import {
  afterClose,
  countingSource,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
} from "./__fixtures__/deploymentHarness";
import { deploymentView } from "./deployments";

// 模拟部署的盘中检查在所有者 DO 一侧（spec §5，SIGLA-1878）：采集 DO 把碰到触发区间的部署连同那根开盘以来的 1m 送来，所有者
// 用引擎在那一分钟按触发价成交、落库、推送；没触发的答回开盘之后的区间。名下部署的触发区间随每次变化报给采集 DO。

const M1 = 60_000;
const H1 = 60 * M1;
const bar = (k: number) => LAST_WARM_BAR + k * H4;

/** 第 1 根交易的 K 线收盘：开多（下一根开盘成交）并挂止损 70000。 */
const STOPPED_SOURCE = countingSource(
  "if (n === warm + 1) strategy.exit('SL', 'L', { stop: 70000 });",
);

/** 第 2 根开盘起每分钟 85000，`dips` 里那几分钟最低价跌到给的价。 */
function minutes(count: number, dips: Readonly<Record<number, number>> = {}, from = bar(2)) {
  return Array.from({ length: count }, (_, index): ArchiveCandle => ({
    time: from + index * M1,
    open: "85000",
    high: "85000",
    low: String(dips[index] ?? 85_000),
    close: "85000",
    volume: "1",
  }));
}

async function deployedAfterFirstBar() {
  const harness = createDeploymentHarness();
  const deployment = await harness.start(STOPPED_SOURCE);
  await harness.advanceTo(afterClose(1));
  return { harness, deployment };
}

describe("被唤醒：碰到离场单的那一分钟成交", () => {
  it("开盘市价单按第一分钟开盘价成交，止损在碰到的那一分钟按止损价平掉；落库、推开仓与平仓，收盘那一步不再平", async () => {
    const { harness, deployment } = await deployedAfterFirstBar();
    harness.at(bar(2) + 3 * M1 + 2_000);
    const result = await harness.runner.intrabar({
      watches: [{ deploymentId: deployment.id, from: bar(2) }],
      minutes: { BTC: minutes(3, { 2: 69_000 }) },
    });

    expect(result).toEqual({
      resolved: [{ deploymentId: deployment.id, from: bar(2), band: null }],
    });
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.account.position).toBeNull();
    expect(view?.deployment.cursor).toBe(bar(1));
    const fills = view?.events.flatMap((event) => (event.kind === "fill" ? [event.fill] : []));
    expect(
      fills?.map(({ time, action, price, trigger }) => [time, action, price, trigger]),
    ).toEqual([
      [bar(2) + 2 * M1, "close", "70000", "stop"],
      [bar(2), "open", "85000", "market"],
    ]);
    expect(harness.notices.map((notice) => [notice.kind, notice.time])).toEqual([
      ["opened", bar(2)],
      ["closed", bar(2) + 2 * M1],
    ]);
    expect(harness.reports.at(-1)).toEqual({ coins: ["BTC"], watches: [] });

    await harness.advanceTo(afterClose(2));
    const trades = deploymentView(harness.deps, deployment.id)?.events.filter(
      (event) => event.kind === "trade",
    );
    expect(trades).toHaveLength(1);
  });

  it("没碰到：答回开盘之后的触发区间（开盘待定的由此定下来），账本不动", async () => {
    const { harness, deployment } = await deployedAfterFirstBar();
    expect(harness.reports.at(-1)?.watches).toEqual([
      {
        deploymentId: deployment.id,
        coin: "BTC",
        from: bar(2),
        to: bar(3),
        below: null,
        above: null,
        openPending: true,
      },
    ]);
    harness.at(bar(2) + M1 + 2_000);
    const result = await harness.runner.intrabar({
      watches: [{ deploymentId: deployment.id, from: bar(2) }],
      minutes: { BTC: minutes(1) },
    });

    expect(result).toEqual({
      resolved: [
        { deploymentId: deployment.id, from: bar(2), band: { below: "70000", above: null } },
      ],
    });
    expect(deploymentView(harness.deps, deployment.id)?.events).toEqual([]);
  });

  it("监视的不是正在走的那一根（采集 DO 手里是旧的），或部署已停：答 null，账本不动", async () => {
    const { harness, deployment } = await deployedAfterFirstBar();
    harness.at(bar(2) + 3 * M1);
    const stale = await harness.runner.intrabar({
      watches: [{ deploymentId: deployment.id, from: bar(1) }],
      minutes: { BTC: minutes(3, { 1: 1 }, bar(1)) },
    });
    expect(stale).toEqual({
      resolved: [{ deploymentId: deployment.id, from: bar(1), band: null }],
    });

    const gone = await harness.runner.intrabar({
      watches: [{ deploymentId: "missing", from: bar(2) }],
      minutes: { BTC: minutes(3, { 1: 1 }) },
    });
    expect(gone).toEqual({ resolved: [{ deploymentId: "missing", from: bar(2), band: null }] });
    expect(deploymentView(harness.deps, deployment.id)?.events).toEqual([]);
  });

  it("触发之前有个整点的资金费还没收录：先不成交（不答，下一分钟再被唤醒）；过了 30 分钟上限就不收付那个整点照常成交", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(STOPPED_SOURCE);
    // 资金费只收录到第 2 根开盘后半小时：1 点那个整点还没有。
    await harness.advanceTo(afterClose(1), bar(2) + 30 * M1);
    const request = {
      watches: [{ deploymentId: deployment.id, from: bar(2) }],
      minutes: { BTC: minutes(66, { 65: 69_000 }) },
    };
    harness.at(bar(2) + 66 * M1 + 2_000);
    expect(await harness.runner.intrabar(request)).toEqual({ resolved: [] });
    expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
    expect(deploymentView(harness.deps, deployment.id)?.events).toEqual([]);

    harness.at(bar(2) + H1 + 30 * M1);
    await harness.runner.intrabar(request);
    const closed = deploymentView(harness.deps, deployment.id)?.events.find(
      (event) => event.kind === "trade",
    );
    expect(closed).toMatchObject({ trade: { exitTime: bar(2) + 65 * M1, exitTrigger: "stop" } });
  });

  it("暂停中的部署：照样报监视，离场单照常在盘中成交", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(STOPPED_SOURCE);
    await harness.advanceTo(afterClose(2));
    await harness.runner.pause(deployment.id);
    expect(harness.reports.at(-1)?.watches).toEqual([
      expect.objectContaining({ deploymentId: deployment.id, from: bar(3), below: "70000" }),
    ]);
    harness.at(bar(3) + 3 * M1 + 2_000);
    await harness.runner.intrabar({
      watches: [{ deploymentId: deployment.id, from: bar(3) }],
      minutes: { BTC: minutes(3, { 2: 69_000 }, bar(3)) },
    });
    expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
  });

  it.each(["running", "paused"])(
    "%s 的部署换版本后，旧止损在首次收盘前继续接受盘中检查",
    async (status) => {
      const { harness, deployment } = await deployedAfterFirstBar();
      await harness.advanceTo(afterClose(2));
      if (status === "paused") await harness.runner.pause(deployment.id);
      const next = harness.version("strategy.cancel('unused');");
      expect(await harness.runner.switchVersion(deployment.id, next)).toMatchObject({
        ok: true,
        deployment: { status, versionId: next },
      });
      expect(harness.reports.at(-1)?.watches).toEqual([
        expect.objectContaining({ deploymentId: deployment.id, from: bar(3), below: "70000" }),
      ]);
      harness.at(bar(3) + 3 * M1 + 2_000);
      await harness.runner.intrabar({
        watches: [{ deploymentId: deployment.id, from: bar(3) }],
        minutes: { BTC: minutes(3, { 2: 69_000 }, bar(3)) },
      });
      expect(deploymentView(harness.deps, deployment.id)?.events).toContainEqual(
        expect.objectContaining({
          kind: "trade",
          trade: expect.objectContaining({
            exitOrderId: "SL",
            exitTrigger: "stop",
            exitPrice: "70000",
            exitTime: bar(3) + 2 * M1,
          }),
        }),
      );
      expect(harness.deps.deployments.snapshot(deployment.id)?.ledger).toMatchObject({
        position: null,
        exits: [],
        armed: [],
      });
    },
  );
});

describe("报给采集 DO 的监视", () => {
  it("收盘推进后：持仓上有价位的报区间（从下一根起）；停了就不报", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(STOPPED_SOURCE);
    expect(harness.reports.at(-1)).toEqual({ coins: ["BTC"], watches: [] });

    await harness.advanceTo(afterClose(2));
    expect(harness.reports.at(-1)?.watches).toEqual([
      {
        deploymentId: deployment.id,
        coin: "BTC",
        from: bar(3),
        to: bar(4),
        below: "70000",
        above: null,
        openPending: false,
      },
    ]);

    harness.at(afterClose(2) + M1);
    await harness.runner.stop(deployment.id);
    expect(harness.reports.at(-1)).toEqual({ coins: [], watches: [] });
  });
});

it("分批止盈成交一档后继续监视剩余档和止损，重复收到同一分钟也只记一次", async () => {
  const harness = createDeploymentHarness();
  const deployment = await harness.start(
    countingSource(`
    if (n === warm + 1) strategy.exit("tiers", "L", { stop: 70000, take_profit_tiers: [
      { limit: 90000, qty_percent: 40 }, { limit: 95000, qty_percent: 60 },
    ] });
  `),
  );
  await harness.advanceTo(afterClose(1));
  const recent = minutes(3).map((minute, index) => ({
    ...minute,
    high: index === 2 ? "91000" : minute.high,
  }));
  harness.at(bar(2) + 3 * M1 + 2_000);
  const request = {
    watches: [{ deploymentId: deployment.id, from: bar(2) }],
    minutes: { BTC: recent },
  };
  const first = {
    resolved: [
      { deploymentId: deployment.id, from: bar(2), band: { below: "70000", above: "95000" } },
    ],
  };
  expect(await harness.runner.intrabar(request)).toEqual(first);
  expect(await harness.runner.intrabar(request)).toEqual(first);
  expect(
    deploymentView(harness.deps, deployment.id)?.events.filter((event) => event.kind === "trade"),
  ).toHaveLength(1);
  harness.at(bar(2) + 4 * M1 + 2_000);
  expect(
    await harness.runner.intrabar({
      ...request,
      minutes: {
        BTC: [...recent, { ...minutes(1, {}, bar(2) + 3 * M1)[0]!, high: "96000", low: "69000" }],
      },
    }),
  ).toEqual({ resolved: [{ deploymentId: deployment.id, from: bar(2), band: null }] });
  await harness.advanceTo(afterClose(2));
  const view = deploymentView(harness.deps, deployment.id);
  expect(view?.account.position).toBeNull();
  expect(
    view?.events.flatMap((event) => (event.kind === "trade" ? [event.trade.exitTrigger] : [])),
  ).toEqual(["stop", "take_profit"]);
});

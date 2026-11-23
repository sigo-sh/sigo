import { describe, expect, it } from "vitest";

import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
} from "./__fixtures__/deploymentHarness";
import {
  liveStartSetup,
  startLiveHarnessWithoutSafetyStop,
} from "./__fixtures__/liveDeploymentHarness";
import { deploymentView, nextDeploymentWake } from "./deployments";

const source = 'if (candle("close", "ETH", "4h", 0) > 10) strategy.entry("cross", "long");';
const firstClose = LAST_WARM_BAR + 2 * H4;

function publishEth(harness: ReturnType<typeof createDeploymentHarness>) {
  const month = "2025-03";
  harness.bucket.overwrite(archiveKeys.candles("ETH", "4h", month), {
    v: 1,
    coin: "ETH",
    interval: "4h",
    month,
    revision: 1,
    candles: [
      [firstClose - H4, "20", "20", "20", "20", "1"],
      [firstClose, "5", "5", "5", "5", "1"],
    ],
  });
}

describe("模拟部署等待观察点行情归档", () => {
  it("跨币 K 线晚到时重排 alarm，到库后才推进并成交", async () => {
    const harness = createDeploymentHarness({ observationCoin: "ETH" });
    const deployment = await harness.start(source);
    expect(harness.reports.at(-1)?.coins).toEqual(["BTC", "ETH"]);
    await harness.advanceTo(afterClose(1));
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(LAST_WARM_BAR);
    expect(nextDeploymentWake(harness.deps)).toBe(firstClose + 40_000);

    publishEth(harness);
    await harness.advanceTo(firstClose + 40_000);
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(firstClose - H4);
    await harness.advanceTo(afterClose(2));
    expect(deploymentView(harness.deps, deployment.id)?.account.position?.direction).toBe("long");
  });

  it("超时仍推进，晚到的数据不会补发该次信号", async () => {
    const harness = createDeploymentHarness({ observationCoin: "ETH" });
    const deployment = await harness.start(source);
    await harness.advanceTo(afterClose(1));
    await harness.advanceTo(firstClose + 100_000);
    expect(nextDeploymentWake(harness.deps)).toBe(firstClose + 120_000);

    await harness.advanceTo(firstClose + 120_000);
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(firstClose - H4);
    publishEth(harness);
    await harness.advanceTo(afterClose(2));
    expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
  });
});

it("启动拒绝归档不认识的引用币", async () => {
  const harness = createDeploymentHarness();
  const result = await harness.runner.start({
    versionId: harness.version(source),
    runConfigId: harness.runConfigId,
  });
  expect(result).toEqual({ ok: false, error: "unknown_market", coin: "ETH" });
});

it("实盘启动拒绝归档不认识的引用币，返回币名且不写入实盘", async () => {
  const harness = liveStartSetup();
  const versionId = harness.version(source);
  harness.backtest({ versionId });
  expect(await harness.runner.startLive({ ...harness.request, versionId }, "mobile")).toMatchObject(
    {
      ok: false,
      error: "unknown_market",
      reasons: expect.arrayContaining([
        expect.objectContaining({
          code: "unknown_market",
          message: expect.stringContaining("ETH"),
        }),
      ]),
    },
  );
  expect(harness.gateway.requests).toEqual([]);
});

it("归档停止采集引用币后直接推进，已归档的最后一根仍按缺失处理", async () => {
  const harness = createDeploymentHarness({ observationCoin: "ETH" });
  const deployment = await harness.start(source);
  harness.retireObservationCoin();
  publishEth(harness);
  await harness.advanceTo(afterClose(1));
  expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(firstClose - H4);
  expect(nextDeploymentWake(harness.deps)).toBe(afterClose(2));
  await harness.advanceTo(afterClose(2));
  expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
});

it("实盘求值复用相同等待口径，数据入库后才提交开仓意图给写端口", async () => {
  const harness = await startLiveHarnessWithoutSafetyStop(source, undefined, "ETH");
  const accountReads = harness.accounts.calls.length;
  const botReads = harness.gateway.reports.length;
  await harness.advance(1);
  expect(harness.view().deployment.cursor).toBe(LAST_WARM_BAR);
  expect(harness.gateway.requests).toEqual([]);
  expect(harness.accounts.calls).toHaveLength(accountReads);
  expect(harness.gateway.reports).toHaveLength(botReads);

  harness.at(firstClose + 40_000);
  expect(await harness.runner.advance()).toEqual([]);
  expect(harness.accounts.calls).toHaveLength(accountReads);
  expect(harness.gateway.reports).toHaveLength(botReads);
  publishEth(harness);
  harness.at(firstClose + 70_000);
  expect(await harness.runner.advance()).toEqual([]);
  expect(harness.view().deployment.cursor).toBe(firstClose - H4);
  expect(harness.gateway.requests.map(({ request }) => request.action)).toContainEqual(
    expect.objectContaining({ kind: "order", coin: "BTC", reduceOnly: false }),
  );
});

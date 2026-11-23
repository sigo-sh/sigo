import { describe, expect, it } from "vitest";

import { MAX_ACTIVE_DEPLOYMENTS } from "../domain/deployment/lifecycle";
import { countingSource, createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import {
  checkScriptDeployment,
  deploymentPreview,
  startScriptDeployment,
} from "./authoringDeployments";
import { ScriptDeploymentRequestSchema } from "./requests";
import { createScript } from "./strategyScripts";

// 编写入口的模拟部署（SIGLA-1880，ADR-0231）：AI 经 Bot 启动 / 暂停 / 停止 / 换版本。Bot 先读预览建确认卡（不写任何东西），
// 用户批准后再执行；启动的运行配置给内容，同一个脚本下按内容复用。装配见 `__fixtures__/deploymentHarness.ts`。

const BTC_4H = { coin: "BTC", interval: "4h", leverage: 2 } as const;

/** 同 `StrategyRpc` 入口：请求先过 zod（补默认值）。 */
const request = (input: unknown) => ScriptDeploymentRequestSchema.parse(input);

describe("checkScriptDeployment：建确认卡前的检查，不写任何东西", () => {
  it("通过：回策略、版本摘要（不带源码）与补全默认值的运行配置；不建运行配置、不建部署", async () => {
    const harness = createDeploymentHarness();
    const versionId = harness.version(countingSource());
    const before = harness.deps.repository.listRunConfigs(harness.scriptId).length;

    const checked = await checkScriptDeployment(
      harness.deps,
      request({ versionId, config: BTC_4H }),
    );

    expect(checked).toMatchObject({
      ok: true,
      script: { id: harness.scriptId, name: "counting" },
      version: { id: versionId, number: 1 },
      config: { ...BTC_4H, initialCapital: "10000", params: {} },
    });
    expect(checked.ok && "source" in checked.version).toBe(false);
    expect(harness.deps.repository.listRunConfigs(harness.scriptId)).toHaveLength(before);
    expect(harness.deps.deployments.listActive()).toEqual([]);
  });

  it("版本不存在 / 币不在归档里 / 杠杆超过该币上限：各回各的错误", async () => {
    const harness = createDeploymentHarness();
    const versionId = harness.version(countingSource());
    expect(
      await checkScriptDeployment(
        harness.deps,
        request({
          versionId: crypto.randomUUID(),
          config: BTC_4H,
        }),
      ),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(
      await checkScriptDeployment(
        harness.deps,
        request({
          versionId,
          config: { ...BTC_4H, coin: "NOPE" },
        }),
      ),
    ).toEqual({ ok: false, error: "unknown_market" });
    // 样例归档里 BTC 的 maxLeverage 是 40
    expect(
      await checkScriptDeployment(
        harness.deps,
        request({ versionId, config: { ...BTC_4H, leverage: 45 } }),
      ),
    ).toEqual({ ok: false, error: "leverage_exceeds_market" });
  });

  it(`活跃部署满 ${MAX_ACTIVE_DEPLOYMENTS} 个：quota_exceeded`, async () => {
    const harness = createDeploymentHarness();
    for (let index = 0; index < MAX_ACTIVE_DEPLOYMENTS; index += 1) await harness.start();
    const versionId = harness.version(countingSource());
    expect(
      await checkScriptDeployment(harness.deps, request({ versionId, config: BTC_4H })),
    ).toEqual({
      ok: false,
      error: "quota_exceeded",
    });
  });
});

describe("startScriptDeployment：按内容复用运行配置，模拟资金 = 运行配置的初始资金", () => {
  it("启动两次同样的配置：只有一份运行配置；模拟资金与回撤上限进部署", async () => {
    const harness = createDeploymentHarness();
    const versionId = harness.version(countingSource());
    const config = { ...BTC_4H, initialCapital: "2500" };
    const before = harness.deps.repository.listRunConfigs(harness.scriptId).length;

    const first = await startScriptDeployment(
      harness.deps,
      harness.runner.start,
      request({
        versionId,
        config,
        maxDrawdownPct: "20",
      }),
    );
    const second = await startScriptDeployment(
      harness.deps,
      harness.runner.start,
      request({
        versionId,
        config,
      }),
    );

    if (!first.ok || !second.ok) throw new Error(JSON.stringify({ first, second }));
    expect(first.deployment).toMatchObject({
      versionId,
      status: "running",
      maxDrawdownPct: "20",
      config: { ...BTC_4H, initialCapital: "2500" },
    });
    expect(second.deployment.runConfigId).toBe(first.deployment.runConfigId);
    expect(harness.deps.repository.listRunConfigs(harness.scriptId)).toHaveLength(before + 1);
  });

  it("币不在归档里：不留下运行配置", async () => {
    const harness = createDeploymentHarness();
    const versionId = harness.version(countingSource());
    const before = harness.deps.repository.listRunConfigs(harness.scriptId).length;
    expect(
      await startScriptDeployment(
        harness.deps,
        harness.runner.start,
        request({
          versionId,
          config: { ...BTC_4H, coin: "NOPE" },
        }),
      ),
    ).toEqual({ ok: false, error: "unknown_market" });
    expect(harness.deps.repository.listRunConfigs(harness.scriptId)).toHaveLength(before);
  });
});

describe("deploymentPreview：确认卡用的部署快照", () => {
  it("回部署、策略、在跑的版本摘要与账户；给了目标版本一并回它", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(countingSource(), { capital: "3000" });
    const next = harness.version(`${countingSource()}\n// v2`);

    const preview = deploymentPreview(harness.deps, {
      deploymentId: deployment.id,
      versionId: next,
    });

    expect(preview).toMatchObject({
      ok: true,
      preview: {
        deployment: { id: deployment.id, status: "running" },
        script: { id: harness.scriptId, name: "counting" },
        version: { id: deployment.versionId, number: 1 },
        targetVersion: { id: next, number: 2 },
        account: { equity: "3000", position: null },
      },
    });
    expect(preview.ok && "source" in preview.preview.version).toBe(false);
    expect(deploymentPreview(harness.deps, { deploymentId: deployment.id })).toMatchObject({
      ok: true,
      preview: { targetVersion: null },
    });
  });

  it("部署不存在 → deployment_not_found；目标版本不属于这个部署的脚本 → version_not_found", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    const other = createScript(harness.deps, { name: "other", description: "" });
    const foreign = harness.version(countingSource(), other.id);

    expect(deploymentPreview(harness.deps, { deploymentId: crypto.randomUUID() })).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(
      deploymentPreview(harness.deps, { deploymentId: deployment.id, versionId: foreign }),
    ).toEqual({ ok: false, error: "version_not_found" });
  });
});

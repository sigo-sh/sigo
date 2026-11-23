import { describe, expect, it } from "vitest";

import { afterClose, createDeploymentHarness } from "../__fixtures__/deploymentHarness";
import { deploymentEquity, deploymentView } from "../deployments";
import { saveVersion } from "../strategyScripts";
import {
  getCustomObservation,
  listCustomObservations,
  saveCustomObservation,
  updateStrategyObservationsFromApp,
} from "./observationLibrary";

// 观察点库（SIG-202）走部署推进 seam：在跑的模拟部署钉在版本上，版本里是保存时钉住的观察点副本，库里中途改了也不影响推进。

const sma = (length: number) =>
  `const average = ta.sma(close, ${length});\nreturn close.at(0) > average;`;

const TREND_RULES = {
  entryExit: [
    {
      id: "exit",
      condition: {
        kind: "not",
        condition: { kind: "true", observation: { kind: "observation", id: "trend" } },
      },
      action: { kind: "close", entryId: "long" },
    },
    {
      id: "enter",
      condition: { kind: "true", observation: { kind: "observation", id: "trend" } },
      action: {
        kind: "open",
        direction: "long",
        entryId: "long",
        size: { kind: "cash", value: 5000 },
      },
    },
  ],
};

const BARS = 60;

/** 用「收盘高于 N 根均线」开一个模拟部署，推进 `BARS` 根；`editAt` 那根之后把库里那条改成 50 根均线。 */
async function runDeployment(length: number, editAt?: number) {
  const harness = createDeploymentHarness();
  const content = {
    name: "Above average",
    description: "True when the close is above its average.",
    output: "boolean" as const,
    inputs: [],
  };
  const created = saveCustomObservation(harness.deps, { ...content, code: sma(length) });
  if (!created.ok) throw new Error(JSON.stringify(created));
  const version = await saveVersion(harness.deps, harness.scriptId, {
    definition: {
      schemaVersion: 1,
      parameters: [],
      observations: [{ id: "trend", kind: "custom", libraryId: created.observation.id }],
      rules: TREND_RULES,
    },
  });
  if (!version.ok) throw new Error(JSON.stringify(version));
  const started = await harness.runner.start({
    versionId: version.version.id,
    runConfigId: harness.runConfigId,
  });
  if (!started.ok) throw new Error(JSON.stringify(started));

  for (let bar = 1; bar <= BARS; bar += 1) {
    await harness.advanceTo(afterClose(bar));
    if (bar === editAt) {
      const edited = saveCustomObservation(harness.deps, {
        ...content,
        observationId: created.observation.id,
        baseRevision: 1,
        code: sma(50),
      });
      expect(edited).toMatchObject({ ok: true, observation: { revision: 2 } });
    }
  }
  const view = deploymentView(harness.deps, started.deployment.id);
  if (view === null) throw new Error("deployment vanished");
  return {
    account: view.account,
    // 事件里只比成交与求值结果，不比随机生成的部署 id
    events: view.events.map((event) => JSON.stringify(event)),
    equity: deploymentEquity(harness.deps, started.deployment.id),
  };
}

describe("改了库里的观察点，在跑部署的推进结果不变", () => {
  it("中途改库的部署与没改的逐根一致；钉 50 根均线的部署则不同（改动确实会改变结果）", async () => {
    const untouched = await runDeployment(20);
    const editedMidway = await runDeployment(20, 10);
    const otherCode = await runDeployment(50);

    expect(untouched.events.length).toBeGreaterThan(0);
    expect(editedMidway).toEqual(untouched);
    expect(otherCode.events).not.toEqual(untouched.events);
  });
});

describe("被谁用：最新版本与在跑部署所用的版本", () => {
  it("部署还在旧版本上：两条都列出，分别标明是最新版本还是有部署；暂停中的部署照样算", async () => {
    const harness = createDeploymentHarness();
    const content = {
      name: "Above average",
      description: "True when the close is above its average.",
      output: "boolean" as const,
      inputs: [],
    };
    const created = saveCustomObservation(harness.deps, { ...content, code: sma(20) });
    if (!created.ok) throw new Error(JSON.stringify(created));
    const observationId = created.observation.id;
    const v1 = await saveVersion(harness.deps, harness.scriptId, {
      definition: {
        schemaVersion: 1,
        parameters: [],
        observations: [{ id: "trend", kind: "custom", libraryId: observationId }],
        rules: TREND_RULES,
      },
    });
    if (!v1.ok) throw new Error(JSON.stringify(v1));
    const started = await harness.runner.start({
      versionId: v1.version.id,
      runConfigId: harness.runConfigId,
    });
    if (!started.ok) throw new Error(JSON.stringify(started));

    saveCustomObservation(harness.deps, {
      ...content,
      observationId,
      baseRevision: 1,
      code: sma(50),
    });
    const v2 = await updateStrategyObservationsFromApp(harness.deps, harness.scriptId, {});
    if (!v2.ok) throw new Error(JSON.stringify(v2));

    const use = { scriptId: harness.scriptId, scriptName: "counting" };
    const deployment = { deploymentId: started.deployment.id, mode: "paper" };
    expect(listCustomObservations(harness.deps)[0]?.usedBy).toEqual([
      {
        ...use,
        versionId: v2.version.id,
        versionNumber: 2,
        revision: 2,
        behind: false,
        latestVersion: true,
        deployments: [],
      },
      {
        ...use,
        versionId: v1.version.id,
        versionNumber: 1,
        revision: 1,
        behind: true,
        latestVersion: false,
        deployments: [{ ...deployment, status: "running" }],
      },
    ]);

    await harness.runner.pause(started.deployment.id);
    expect(listCustomObservations(harness.deps)[0]?.usedBy[1]?.deployments).toEqual([
      { ...deployment, status: "paused" },
    ]);

    expect(await harness.runner.stop(started.deployment.id)).toMatchObject({ ok: true });
    expect(await harness.runner.deleteScript(harness.scriptId)).toEqual({ ok: true });
    expect(listCustomObservations(harness.deps)[0]?.usedBy).toEqual([]);
    expect(getCustomObservation(harness.deps, { observationId })).toMatchObject({
      ok: true,
      observation: { usedBy: [] },
    });
  });
});

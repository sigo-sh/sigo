import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";

import type { DeploymentDeps } from "@sigla/strategy/server";
import {
  FakeLiveAccountReader,
  GOLDEN_TEMPLATE_BACKTESTS,
  type FakeLiveTradingGateway,
} from "@sigla/strategy/testing";

import type { StrategyOwner } from "../../src/owner/StrategyOwner";
import { createDeployable, seedSampleArchive, START } from "./deploymentWorld";

// 实盘部署集成测的共用摆设（SIGLA-2047 起）：在真 StrategyOwner 里接上 fake Bot / fake HL 账户。

/** 在真 StrategyOwner 里接上 fake Bot / fake HL 账户，备好回测并从手机启动一个实盘部署。 */
export async function startLive(
  user: { readonly id: string; readonly mobile: string },
  source: string,
  gateway: FakeLiveTradingGateway,
  accounts = new FakeLiveAccountReader(),
) {
  const owner = env.STRATEGY_OWNER.getByName(user.id);
  await seedSampleArchive();
  const { versionId, runConfigId } = await createDeployable(source, user.mobile);
  const started = await runInDurableObject(owner, async (instance, state) => {
    const deps = (instance as unknown as { deploymentDeps: DeploymentDeps }).deploymentDeps;
    Object.assign(deps, {
      live: {
        enabled: true,
        owner: user.id,
        network: "testnet",
        gateway,
        accounts,
      },
    });
    const config = deps.repository.getRunConfig(runConfigId)!.config;
    deps.repository.saveBacktest(
      {
        id: crypto.randomUUID(),
        versionId,
        runConfigId,
        config,
        requestedRange: { from: 0, to: 1 },
        range: { from: 0, to: 1 },
        truncated: false,
        dataRevision: 1,
        engineVersion: "test",
        createdAt: START,
        outcome: {
          status: "completed",
          result: GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result,
        },
      },
      "alarm-live",
    );
    const result = await (instance as StrategyOwner).startLiveDeployment(
      { mode: "live", versionId, runConfigId, capital: "1000" },
      "mobile",
    );
    return { result, alarm: await state.storage.getAlarm() };
  });
  if (!started.result.ok) throw new Error(JSON.stringify(started.result));
  gateway.requests.length = 0;
  return { owner, deployment: started.result.deployment, versionId, alarm: started.alarm };
}

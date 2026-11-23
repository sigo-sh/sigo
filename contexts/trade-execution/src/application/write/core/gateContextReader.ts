import type { ToolNetwork } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";

import type { GateContext } from "../../../domain/calculators/write/writePolicyGate";
import type { TradingPolicy } from "../../../domain/entities/tradingPolicy";
import { readTradingUsage } from "./tradingUsageReader";
import type { WritePipelineDeps } from "./WritePipeline";

/**
 * 策略闸上下文的唯一组装处（SIG-24）：写管线骨架在这里读一次 settings 快照（策略 + kill switch）、执行账本用量，开仓时再读日亏；来源相关
 * 的六个字段由调用方给的 `scope` 原样透传。日亏只在 `opensPosition` 为真时读（闸只在开仓分支看它），读不到（readers / portfolio 抛错）→
 * null，由闸 fail-closed，同时记一行结构化日志（不带账户地址），免得开仓被拒却查不到读失败。
 */
export async function readGateContext(
  deps: Pick<WritePipelineDeps, "settings" | "executions" | "now"> & {
    /** venue 的日亏读口（只在开仓时调；抛错按读不到）。 */
    readonly readDayPnl: (network: ToolNetwork, account: Address) => Promise<string | null>;
  },
  target: { readonly network: ToolNetwork; readonly account: Address },
  scope: Pick<
    GateContext,
    "tainted" | "source" | "entry" | "routine" | "modelOrigin" | "customEndpointContext"
  >,
  opensPosition: boolean,
): Promise<{ readonly policy: TradingPolicy; readonly context: GateContext }> {
  const { policy, killSwitch } = deps.settings();
  const usage = readTradingUsage(deps.executions, target.network, deps.now());
  const dayPnlUsd = opensPosition
    ? await deps.readDayPnl(target.network, target.account).catch((error: unknown) => {
        console.error(
          JSON.stringify({
            event: "gate_day_pnl_read_failed",
            network: target.network,
            error: error instanceof Error ? error.message : "unknown",
          }),
        );
        return null;
      })
    : null;
  return {
    policy,
    context: {
      tainted: scope.tainted,
      source: scope.source,
      entry: scope.entry,
      routine: scope.routine,
      modelOrigin: scope.modelOrigin,
      customEndpointContext: scope.customEndpointContext,
      killSwitch: killSwitch.engaged,
      usage,
      dayPnlUsd,
    },
  };
}

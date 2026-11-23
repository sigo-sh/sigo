import type { ToolNetwork } from "@sigla/agent-tooling";

import {
  submittedExecutionOf,
  tradingUsageOf,
  usageWindowStart,
} from "../../../domain/calculators/write/tradingUsage";
import type { TradingUsageInput } from "../../../domain/calculators/write/writePolicyGate";
import type { VenueExecutionRepository } from "../../../infrastructure/sqlite/repositories/VenueExecutionRepository";

/** 该网络 bot 的当日交易用量（SIGLA-1833）：执行账本里已提交的尝试 → action 数与累计 notional。 */
export function readTradingUsage(
  executions: VenueExecutionRepository,
  network: ToolNetwork,
  now: Date,
): TradingUsageInput {
  return tradingUsageOf(
    executions
      .submittedSince(network, usageWindowStart(now).toISOString())
      .flatMap((execution) => submittedExecutionOf(execution) ?? []),
    now,
  );
}

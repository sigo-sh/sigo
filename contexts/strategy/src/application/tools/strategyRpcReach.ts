import { ContractResponseError } from "@sigla/contract-kit";

import type { StrategyRpcPort } from "../../server";
import { STRATEGY_RPC_ACCOUNT_READ_BUSY } from "../deployment/live/liveTrading";

/** RPC 本身失败（binding 抛错：没部署 / 发版中 / 超时）的哨兵值。 */
export const UNREACHABLE = Symbol("strategy worker unreachable");

/**
 * 发一次 RPC：binding 抛错 → `UNREACHABLE`；结果怎么映射不归它管。出参不合契约（`ContractResponseError`）是两边版本 / 实现的 bug，
 * 照常抛，不报成服务不可用。
 */
export type Reach = <T>(
  call: (strategy: StrategyRpcPort) => Promise<T>,
) => Promise<T | typeof UNREACHABLE>;

export function reachOf(
  strategy: () => StrategyRpcPort,
  onUnreachable: (error: unknown) => void,
): Reach {
  return async (call) => {
    try {
      return await call(strategy());
    } catch (error) {
      if (error instanceof ContractResponseError) throw error;
      // 策略端已把额度耗尽记为 warn，调用端沿用可重试的服务不可用结果。
      if (!(error instanceof Error && error.message === STRATEGY_RPC_ACCOUNT_READ_BUSY))
        onUnreachable(error);
      return UNREACHABLE;
    }
  };
}

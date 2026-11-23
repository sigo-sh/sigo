/**
 * 测试摆设：`AccountSummary` 实体 → HL `clearinghouseState` wire（`createTestPerpsRuntime` 的
 * `clearinghouseStates` 摆设 / `runtime.sdk.push("allDexsClearinghouseState", …)` 换帧用）。
 *
 * 壳测试习惯用实体描述账户（`new Position({...})` 带 cumFunding / marginUsed 等），改绑 fake runtime
 * 后真读 hook 只认 wire；这里把实体字段逐项回写成 wire，经真 mapper 再读回同一份实体。
 * 只回写实体持有的字段：wire 侧的 positionValue / unrealizedPnl / ROE 等派生量填零（读模型不取它们）。
 */
import type { AccountSummary } from "../domain/entities/AccountSummary";
import type { Position } from "../domain/entities/Position";

function positionWire(position: Position): unknown {
  return {
    type: "oneWay",
    position: {
      coin: position.coin,
      szi: position.signedSize.toFixed(),
      leverage:
        position.marginMode === "isolated"
          ? {
              type: "isolated",
              value: position.leverage,
              rawUsd: position.isolatedRawUsd?.toFixed() ?? "0",
            }
          : { type: "cross", value: position.leverage },
      entryPx: position.entryPrice.toFixed(),
      positionValue: "0",
      unrealizedPnl: "0",
      returnOnEquity: "0",
      liquidationPx: position.liquidationPrice?.toFixed() ?? null,
      marginUsed: position.marginUsed.toFixed(),
      maxLeverage: position.leverage,
      cumFunding: {
        allTime: position.cumFunding.allTime.toFixed(),
        sinceOpen: position.cumFunding.sinceOpen.toFixed(),
        sinceChange: position.cumFunding.sinceChange.toFixed(),
      },
    },
  };
}

/** 一个 DEX 的账户实体 → 该 DEX 的 `clearinghouseState` wire。 */
export function clearinghouseStateWireOf(account: AccountSummary): unknown {
  const summary = {
    accountValue: account.accountValue.toFixed(),
    totalNtlPos: "0",
    totalRawUsd: "0",
    totalMarginUsed: account.totalMarginUsed.toFixed(),
  };
  return {
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMarginUsed: account.maintenanceMarginUsed.toFixed(),
    withdrawable: account.withdrawable.toFixed(),
    assetPositions: account.positions.map(positionWire),
    time: 0,
  };
}

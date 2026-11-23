import { toRunView } from "@sigla/bot/server";
import { calcLiquidationDistance, isMainDexPerpCoin } from "@sigla/perps/server";
import { marginRatioFromAccountModeSummary } from "@sigla/portfolio/server";
import type {
  ConnectorConditionReader,
  MarketConditionReader,
  RoutineHost,
} from "@sigla/routines/server";
import type { Address, Candle } from "@sigla/shared-kernel/server";
import { ownerAccountModeSummary, type HlReaders } from "@sigla/trade-execution/server";

import type { OwnerStores } from "./ownerStores";
import { runHitsOf } from "./routinePayloads";

// routines 声明的宿主端口在组合根的实现（ADR-0327 规则一 / 规则四）：Bot 名单、所有者状态、Run 记录与连接事实都是核心 / connectors 仓储里的东西，
// routines 不 import 它们。

/** 宿主端口：Bot 名单、所有者状态、Run 记录（核心仓储）。 */
export function createRoutineHost(db: OwnerStores): RoutineHost {
  return {
    botExists: (botId) => db.bots.get(botId) !== null,
    ownerStatus: () => db.owner.get()?.status ?? null,
    recentRuns: (routineId, limit) =>
      db.runs.listByRoutine(routineId, limit).map((run) => ({
        ...toRunView(run, db.runs.listToolCalls(run.runId)),
        hits: runHitsOf(run),
      })),
    runExists: (runId) => db.runs.get(runId) !== null,
    sourceRun: (runId) => {
      const run = db.runs.get(runId);
      return run === null ? null : { tainted: run.tainted, customContext: run.customContext };
    },
    hasRunningRun: (routineId) => db.runs.hasRunningForRoutine(routineId),
    detachRoutine: (routineId) => db.runs.detachRoutine(routineId),
  };
}

/** connector 条件读的连接事实（connectors 的连接仓储）。 */
export function createConnectorConditionReader(db: OwnerStores): ConnectorConditionReader {
  return {
    list: () => db.connections.list(),
    get: (connectionId) => db.connections.get(connectionId),
    grantsForBot: (botId) => db.connections.grantsForBot(botId),
  };
}

/**
 * 条件检查的市场读端口（规则三）：HL 读来自 trade-execution、强平距离来自 perps、保证金率来自 portfolio——与 App 账户卡同一份公式。
 * 一个检查节拍造一份：assetCtxs / 主 DEX 账户等同一拍内只读一次（并发调用共享同一个 Promise）。
 */
export function createMarketConditionReader(
  readers: Pick<
    HlReaders,
    "assetCtxs" | "candles" | "mainDexAccount" | "spotAccount" | "spotValuation" | "accountMode"
  >,
): MarketConditionReader {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    let pending = cache.get(key) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = load();
      cache.set(key, pending);
    }
    return pending;
  };
  return {
    candles: async ({ coin, startTime, endTime }) =>
      (await readers.candles({ coin, interval: "1m", startTime, endTime })).map(minuteCandle),
    fundingRates: async () => {
      const ctxs = await once("assetCtxs", () => readers.assetCtxs());
      return new Map([...ctxs.entries()].map(([coin, ctx]) => [coin, ctx.funding]));
    },
    positions: async (owner) => {
      const [account, ctxs] = await Promise.all([
        once("mainDexAccount", () => readers.mainDexAccount(owner)),
        once("assetCtxs", () => readers.assetCtxs()),
      ]);
      return new Map(
        account.summary.positions
          .filter((position) => !position.isFlat)
          .map((position) => {
            const markPx = ctxs.get(position.coin)?.markPx;
            const distance =
              markPx === undefined
                ? undefined
                : calcLiquidationDistance({ markPx, liquidationPx: position.liquidationPrice });
            return [
              position.coin,
              {
                szi: position.signedSize.toFixed(),
                liquidationDistance: distance === undefined ? null : distance.toFixed(),
              },
            ] as const;
          }),
      );
    },
    marginRatio: async (owner: Address) => {
      const [account, mode, spotFields, valuation] = await Promise.all([
        once("mainDexAccount", () => readers.mainDexAccount(owner)),
        once("accountMode", () => readers.accountMode(owner)),
        once("spotAccount", () => readers.spotAccount(owner)),
        once("spotValuation", () => readers.spotValuation()),
      ]);
      const { summary } = ownerAccountModeSummary({ mode, account, spotFields, valuation });
      return marginRatioFromAccountModeSummary(summary)?.toFixed() ?? null;
    },
  };
}

function minuteCandle(candle: Candle) {
  return { openTime: candle.t, high: candle.h, low: candle.l, close: candle.c };
}

/** 主 DEX perp 币名（Routine 条件校验币存在用）：`metaAndAssetCtxs` 的全部 perp 币按 perps 的主 DEX 规则筛。 */
export function mainDexPerpCoins(allCoins: Iterable<string>): string[] {
  return [...allCoins].filter(isMainDexPerpCoin);
}

import { DatabaseSync } from "node:sqlite";
import { runInThisContext } from "node:vm";

import { createInProcessStrategyRpc } from "../../../testing/inProcessStrategyRpc";

// 观察点库用例（SIG-202）共用的摆设：主 seam 的进程内策略 RPC（真校验、真编译、真引擎、样例行情）与常用的观察点、策略写法。

export const OWNER = "owner";

export function rpcHarness() {
  return createInProcessStrategyRpc({
    openDatabase: () => new DatabaseSync(":memory:"),
    evaluate: (source, filename) => runInThisContext(source, { filename }),
  });
}
export type Rpc = ReturnType<typeof rpcHarness>;
export type SaveContent = Parameters<Rpc["saveStrategyVersion"]>[0]["request"];

export const observation = (id: string, barsAgo?: number) =>
  ({ kind: "observation", id, ...(barsAgo === undefined ? {} : { barsAgo }) }) as const;
export const parameter = (id: string) => ({ kind: "parameter", id }) as const;

export const ABOVE_SMA_20 = {
  name: "Above average",
  description: "True when the close is above its 20-candle average.",
  output: "boolean",
  code: "const average = ta.sma(close, 20);\nreturn close.at(0) > average;",
} as const;
export const ABOVE_SMA_50_CODE =
  "const average = ta.sma(close, 50);\nreturn close.at(0) > average;";

export async function createObservation(
  rpc: Rpc,
  content: Parameters<Rpc["saveCustomObservation"]>[0]["request"],
) {
  const saved = await rpc.saveCustomObservation({ ownerId: OWNER, request: content });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  return saved.observation;
}

/** 「高于均线就持有多单」：引用库里的一条真 / 假型观察点。 */
export function trendDefinition(libraryId: string, revision?: number) {
  return {
    schemaVersion: 1,
    parameters: [],
    observations: [
      { id: "trend", kind: "custom", libraryId, ...(revision === undefined ? {} : { revision }) },
    ],
    rules: {
      entryExit: [
        {
          id: "exit",
          condition: {
            kind: "not",
            condition: { kind: "true", observation: observation("trend") },
          },
          action: { kind: "close", entryId: "long", reason: "Below average" },
        },
        {
          id: "enter",
          condition: { kind: "true", observation: observation("trend") },
          action: { kind: "open", direction: "long", entryId: "long" },
        },
      ],
    },
  };
}

/** 与 `trendDefinition` 等价的手写脚本。 */
export function trendSource(length: number): string {
  return `
const average = ta.sma(close, ${length});
const above = close.at(0) > average;
const trend = Number.isFinite(average) ? above : null;
if (trend === false) {
  strategy.close("long", { reason: "Below average" });
} else if (trend === true) {
  strategy.entry("long", "long");
}
`;
}

export async function save(rpc: Rpc, content: SaveContent) {
  const saved = await rpc.saveStrategyVersion({ ownerId: OWNER, request: content });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  return saved;
}

export async function backtestVersion(
  rpc: Rpc,
  versionId: string,
  params: Record<string, number> = {},
) {
  const result = await rpc.runStrategyBacktest({
    ownerId: OWNER,
    request: {
      versionId,
      config: { coin: "BTC", interval: "4h", leverage: 2, params },
      lookback: { amount: 1, unit: "years" },
    },
  });
  if (!result.ok) throw new Error(result.error);
  if (result.backtest.outcome.status !== "completed") {
    throw new Error(JSON.stringify(result.backtest.outcome));
  }
  const details = await rpc.getBacktestDetails(OWNER, result.backtest.id);
  if (!details.ok) throw new Error(details.error);
  return { reused: result.reused, report: result.backtest.outcome.result, ...details.details };
}

/** 回测结果的可比较部分（去掉是否复用）。 */
export async function backtestOf(
  rpc: Rpc,
  content: SaveContent,
  params: Record<string, number> = {},
) {
  const saved = await save(rpc, content);
  const { reused: _reused, ...result } = await backtestVersion(rpc, saved.version.id, params);
  return JSON.stringify(result);
}

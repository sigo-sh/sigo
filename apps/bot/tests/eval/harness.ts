// 行为 eval 的 node 宿主（SIGLA-1839；SIGLA-2017 起 Run 驱动本体搬到 `src/eval/runCase.ts`，与 staging nightly 共用）：
// 这里只造 cassette 闸要的确定性替身——
// - `hl__*` 读 = fake HL（`@sigla/bot/testing` 预录 `/info`，与 `ConditionCheckService.integration.test.ts` 同一替身），时钟固定；
// - 策略脚本 tool = 进程内 `StrategyRpc`（`@sigla/strategy/testing`：真校验、真引擎，回测落到样例行情），每个用例一个新所有者库，
//   id 按序递增（录像里的 tool 结果逐字节可复现）。
import { runInThisContext } from "node:vm";

import { createInfoClientOver, NetworkConfig, type Address } from "@sigla/shared-kernel/server";
import { StrategyToolService } from "@sigla/strategy/server";
import { createInProcessStrategyRpc, type SyncSqliteDatabase } from "@sigla/strategy/testing";
import { createHyperliquidReaders, HlReadService } from "@sigla/trade-execution/server";
import {
  FAKE_HL_INFO_URL,
  FAKE_HL_NOW,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
} from "@sigla/trade-execution/testing";

import {
  EVAL_OWNER,
  runCase as runCaseOn,
  type CaseRun,
  type EvalToolHost,
  type RunCaseOptions,
  type EvalCase as SharedEvalCase,
} from "../../src/eval/runCase";

export { type CaseRun, type EvalWebPage, type StrategyCall } from "../../src/eval/runCase";

export interface EvalCase extends SharedEvalCase {
  readonly seedStrategy?: { readonly name: string; readonly source: string };
}

/**
 * `node:sqlite` 的 `DatabaseSync`（Node ≥ 22.5）。apps 统一的 `@types/node` 20 没有它的类型，经 `getBuiltinModule` 按用到的
 * 结构取，不为 eval 单独升类型版本。
 */
const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as {
  readonly DatabaseSync: new (
    path: string,
    options: { readonly enableForeignKeyConstraints: boolean },
  ) => SyncSqliteDatabase;
};

/** 每个用例一个进程内 strategy Worker：新库、按序递增的 id（录像里的 tool 结果逐字节可复现）。 */
function evalStrategyRpc() {
  let seq = 0;
  return createInProcessStrategyRpc({
    openDatabase: () => new DatabaseSync(":memory:", { enableForeignKeyConstraints: true }),
    evaluate: (code, fileName) => runInThisContext(code, { filename: fileName }),
    newId: () => `00000000-0000-4000-8000-${String((seq += 1)).padStart(12, "0")}`,
  });
}

/** fake HL：`/info` 直接落到预录响应，不经网络。 */
function fakeHlReadService(nonce: () => string): HlReadService {
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  const info = createInfoClientOver(network, (inner) => ({
    isTestnet: inner.isTestnet,
    request: async <T>(_endpoint: "info", payload: unknown): Promise<T> => {
      const response = await handleFakeHyperliquidRequest(
        new Request(FAKE_HL_INFO_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      if (response === null || !response.ok) throw new Error("fake HL rejected the request");
      return (await response.json()) as T;
    },
  }));
  return new HlReadService(createHyperliquidReaders(info), { now: () => FAKE_HL_NOW, nonce });
}

/** cassette 闸的宿主：fake HL + 进程内 strategy + 固定时钟。 */
export const FAKE_EVAL_HOST: EvalToolHost = {
  hl: fakeHlReadService,
  owner: FAKE_HL_USER as Address,
  network: "mainnet",
  strategy: () => {
    const rpc = evalStrategyRpc();
    return new StrategyToolService({ strategy: () => rpc });
  },
  now: FAKE_HL_NOW,
};

export async function runCase(
  evalCase: EvalCase,
  options: Omit<RunCaseOptions, "host">,
): Promise<CaseRun> {
  const seed = evalCase.seedStrategy;
  if (seed === undefined) return runCaseOn(evalCase, { ...options, host: FAKE_EVAL_HOST });
  const rpc = evalStrategyRpc();
  const saved = await rpc.saveStrategyVersion({ ownerId: EVAL_OWNER, request: seed });
  if (!saved.ok) throw new Error(`invalid seed for ${evalCase.id}: ${JSON.stringify(saved)}`);
  const host = {
    ...FAKE_EVAL_HOST,
    strategy: () => new StrategyToolService({ strategy: () => rpc }),
  };
  return runCaseOn(evalCase, { ...options, host });
}

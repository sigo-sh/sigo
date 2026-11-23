// `@sigla/strategy/testing` —— 策略 context 的测试摆设（contexts/strategy 单测与 apps/strategy 的 workerd 集成测共用）：
// HL `/info` 预录替身（SIGLA-1871「测试不打真网」）、样例行情分块（SIGLA-1869，回测链路与黄金回测）、内存版分块存储、
// 官方模板的黄金回测快照（SIGLA-1870：沙箱里跑出的结果必须与它逐字段一致）、进程内的 `StrategyRpc`（SIGLA-1876：给 apps/bot
// 的 node 评测，node 内建由调用方注入）。
// 只给测试 import；Worker 运行时只走 `@sigla/strategy/server`。

import channelBreakoutGolden from "./application/__golden__/channel-breakout.btc-4h-2025q1.json";
import emaTrendGolden from "./application/__golden__/ema-trend.btc-4h-2025q1.json";
import rsiReversionGolden from "./application/__golden__/rsi-reversion.btc-4h-2025q1.json";
import type { BacktestResult } from "./domain/engine/backtest";

export {
  FAKE_HL_INFO_URL,
  FAKE_MINUTES,
  FakeHyperliquidInfo,
  handleFakeHyperliquidRequest,
  RECORDED_HL_END,
  recordedCandles,
  recordedFunding,
} from "./testing/fakeHyperliquid";
export type { FakeHlRequest, FakeHyperliquidOptions } from "./testing/fakeHyperliquid";
export { createMemoryChunkBucket } from "./testing/memoryChunkBucket";
export { createInProcessStrategyRpc, strategyRpcClientOf } from "./testing/inProcessStrategyRpc";
export type { InProcessStrategyRuntime } from "./testing/inProcessStrategyRpc";
export { syncSqliteStorage } from "./testing/syncSqliteStorage";
export type { SyncSqliteDatabase } from "./testing/syncSqliteStorage";
export type { MemoryChunkBucket } from "./testing/memoryChunkBucket";
export {
  SAMPLE_ARCHIVE_RANGE,
  SAMPLE_CHUNKS,
  SAMPLE_MINUTE_CHUNKS,
  SAMPLE_MINUTE_RANGE,
  sampleChunkSource,
  sampleMinuteCoverageChunks,
} from "./infrastructure/archive/sampleArchive";
export {
  sampleCoverageIndex,
  SYNTHETIC_15M,
  syntheticFifteenMinuteChunks,
} from "./testing/deploymentArchive";
export { archiveKeys } from "./infrastructure/archive/chunkFormat";

/**
 * 官方模板在整份样例归档（`SAMPLE_ARCHIVE_RANGE`）上的黄金回测结果（`goldenBacktest.test.ts` 产出的快照，进程内由转译产物
 * 跑出）。workerd 里不能求值，沙箱链路的集成测拿它当期望值。
 */
export const GOLDEN_TEMPLATE_BACKTESTS: Readonly<
  Record<
    "rsi-reversion" | "ema-trend" | "channel-breakout",
    { readonly leverage: number; readonly result: BacktestResult }
  >
> = {
  "rsi-reversion": { leverage: 2, result: rsiReversionGolden as BacktestResult },
  "ema-trend": { leverage: 3, result: emaTrendGolden as BacktestResult },
  "channel-breakout": { leverage: 2, result: channelBreakoutGolden as BacktestResult },
};

export { FakeLiveTradingGateway, FakeLiveAccountReader } from "./testing/fakeLiveTrading";

// —— 壳测试的 fake runtime（ADR-0323 §5）：绑到 `strategyRuntimeSlot`，真 hook 跑在内存端点替身上 ——
export {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
} from "./testing/createTestStrategyRuntime";
export type { TestStrategyRuntimeOptions } from "./testing/createTestStrategyRuntime";
export type { StrategyApi } from "./infrastructure/client/strategyApi";
// 测试摆设要构造的错误与纯函数（已移出 `.` 门）
export { StrategyApiError } from "./infrastructure/client/strategyApiError";

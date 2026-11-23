// @sigla/prediction/testing —— Prediction context 测试摆设（apps/web 壳测试共用；ADR-0323 §5 / ADR-0341）。
// 壳测试不再 `vi.mock("@sigla/prediction")`：用 `createTestPredictionRuntime` 绑 `predictionRuntimeSlot`，
// 真 hook 跑在假 transport / 假链上只读 / 假 REST 上；造夹具用下面这些实体类。

export { createTestPredictionRuntime } from "./testing/createTestPredictionRuntime";
export type {
  TestPredictionHandler,
  TestPredictionJson,
  TestPredictionRequest,
  TestPredictionRuntime,
  TestPredictionRuntimeOptions,
} from "./testing/createTestPredictionRuntime";

// —— 实体类（壳测试造夹具要 `new`；壳生产代码只用类型，从包根取）——
export { OutcomeToken } from "./domain/entities/OutcomeToken";
export { PolymarketWallet } from "./domain/entities/PolymarketWallet";
export { PredictionAccount } from "./domain/entities/PredictionAccount";
export { PredictionActivity } from "./domain/entities/PredictionActivity";
export { PredictionComment } from "./domain/entities/PredictionComment";
export { PredictionEvent } from "./domain/entities/PredictionEvent";
export { PredictionEventTrade } from "./domain/entities/PredictionEventTrade";
export { PredictionMarket } from "./domain/entities/PredictionMarket";
export { PredictionOrder } from "./domain/entities/PredictionOrder";
export { PredictionPosition } from "./domain/entities/PredictionPosition";
export { WithdrawalQuote } from "./domain/entities/WithdrawalQuote";

/** 摆一笔在途提现记录（`withdrawalTrackerStore` 不出门；相位由记录 + 桥 `/status/:address` 路由共同推出）。 */
export { readWithdrawalRecord, seedWithdrawalRecord } from "./testing/seedWithdrawalRecord";

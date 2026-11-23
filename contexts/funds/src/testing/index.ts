/** @sigla/funds/testing —— Funds context 测试摆设。 */
export {
  useFundingCapabilitySelectionDouble,
  type FundingCapabilityReadsDouble,
} from "./fundingCapabilitySelectionDouble";
export { useUsdcWithdrawDouble, type UsdcWithdrawSourcesDouble } from "./usdcWithdrawDouble";
export { useWithdrawSessionDouble, type WithdrawSessionHooksDouble } from "./fundsSessionDoubles";

// —— 测试摆设 re-export ——（壳测试构造实体 / 路线 / 失败用；生产代码经 `.` 门的读模型 hook 取值）
export { createCoreEvmTransferAsset } from "../domain/CoreEvmTransferAsset";
export { createCoreEvmTransferPreflight } from "../application/CoreEvmTransferPreflight";
export {
  createCoreTokenSendAsset,
  createCoreTokenSendPerpsAsset,
  validateCoreTokenSendAmount,
} from "../domain/core-token-send/CoreTokenSendAsset";
export { validateCoreTokenSendDestination } from "../domain/core-token-send/coreTokenSendDestination";
export { getDefaultFundingRoute, getFundingRoutes } from "../domain/FundingRoute";
export { defaultUsdcRouting, resolveUsdcRouting } from "../domain/usdcRouting";
export { fundingRouteQuote } from "../domain/funding-quote/fundingRouteQuote";
export { unitDepositSafetyNotice } from "../domain/unit/unitDepositSafetyNotice";
export { WithdrawWriteError } from "../domain/withdraw/WithdrawError";
export { HyperEvmWithdrawalBlockedError } from "../domain/withdraw/hyperEvmWithdrawalGate";
export { depositArrivalReadiness } from "../application/views/fundingAmountRules";
export { readFundingError } from "../application/views/fundingErrorReading";
export {
  createTestFundsIo,
  createTestFundsRuntime,
  type TestFundsIoOptions,
  type TestFundsRuntimeOptions,
  type TestHyperEvmReader,
  type TestUsdtSwapChain,
} from "./createTestFundsRuntime";
export {
  resetFundsStores,
  TestFundsProvider,
  type TestFundsProviderProps,
} from "../headless/testing/TestFundsProvider";
// 「上次用过的提现目的地址」的写口：测试据此摆预填（生产由提现提交时写）。
export { rememberWithdrawDestination } from "../headless/stores/withdrawDestinationMemoryStore";
// Flow store 的写口：壳测试经真 store 的 `begin` / `dispatch` 把 Deposit / Withdrawal / Core↔EVM 划转 Flow
// 推到各相位，再让真读 hook 投影（生产由提交编排写入）。
export { depositFlowKey, depositFlowStore } from "../headless/stores/depositFlowStore";
export { withdrawalFlowKey, withdrawalFlowStore } from "../headless/stores/withdrawalFlowStore";
export {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
} from "../headless/stores/coreEvmTransferFlowStore";
// Unit 充值地址的会话内漂移记录（模块级，生产随 App 重启复位）：壳测试在用例间 `clear()`，免得上一个用例见过的地址
// 把下一个用例判成漂移。
export { unitDepositAddressSession } from "../headless/hooks/useUnitDepositAddress";

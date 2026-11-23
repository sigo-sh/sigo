// `@sigla/funds/shell`：两壳**非渲染代码**专用门（ADR-0323 §5 落地注 SIG-111）。消费方：apps/web、apps/mobile 的
// 出入金表单 / 弹窗 / 余额行——参数全来自壳本地 state / props / 别的 context 读或本包 hook 的返回值、纯参数入纯值出
// 的校验、投影与格式化（渲染期与写回调里同一个调用，如 `onError` → toast 的 `readFundingError`）。
// 无 React / zustand；要自己取数的派生走 `.` 门的读模型 hook。只放壳确有消费的名字。

// 资金写失败的安全读法
export { readFundingError } from "./application/views/fundingErrorReading";

// 出入金金额：报价、裁决、快捷比例、到账桥入就绪度、HyperEVM route 发布门与读源 demand
export {
  depositArrivalReadiness,
  fundingAmountPresets,
  quoteFundingRoute,
} from "./application/views/fundingAmountRules";
export {
  depositAmountVerdict,
  withdrawAmountVerdict,
} from "./domain/funding-quote/fundingRouteQuote";
export { offersHyperEvmRoute } from "./domain/FundingRoute";
export { fundsSourcesDemand } from "./headless/hooks/funds-session/fundsAccountSources";

// Spot 读 → Send / EVM Transfer 资产、可用性与下拉候选集（输入为 null ⇒ 稳定空数组 / null）
export {
  toCoreTokenSendAsset,
  hyperCoreUsdcAvailable,
} from "./domain/hypercore-spot/hyperCoreSpotToken";
export { toCoreEvmTransferAvailability } from "./application/hypercore-spot/hyperCoreSpotAssets";
export {
  linkedCoreEvmTransferAssets,
  toCoreEvmTransferAssetOptions,
  toCoreTokenSendCoinOptions,
} from "./application/hypercore-spot/hyperCoreSpotAssetOptions";

// HyperEVM route / Core↔EVM 划转展示：余额取整、HYPE gas、提交前闸原因、到账预估
export {
  coreEvmTransferBalanceText,
  hypeGasText,
  hyperEvmWithdrawalBlockOf,
} from "./application/views/hyperEvmFundingView";
export { withdrawalFlowArrivalEta } from "./domain/withdrawal-flow/WithdrawalFlow";

// Perps ⇄ Spot 内部划转表单
export { internalTransferForm } from "./application/views/internalTransferForm";

// Unit：提现表单校验 / 签名金额、写失败落地口径、提现 spot token 解析、收款安全须知
export {
  unitWithdrawForm,
  withdrawSubmissionDispositionOf,
} from "./application/views/unitFundingView";
export { resolveUnitWithdrawSpotAssetState } from "./domain/unit/unitWithdrawSpotAsset";
export { unitDepositSafetyNotice } from "./domain/unit/unitDepositSafetyNotice";

// 用户填写的提现目的地址校验（ADR-0160；制裁闸另走 `.` 门 `useWithdrawDestinationScreening`）
export { validateWithdrawDestination } from "./domain/withdraw/withdrawDestination";

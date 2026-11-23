// @sigla/funds — Funds Movement context 的**唯一（纯 headless）门**（ADR-0049，supersede 0034 的 /web 子路径）。
// 只发布类型、平台中立 hook 与壳装配（ADR-0323 §5；RN/Hermes 直接可消费，apps/web 与 apps/mobile 共享）：
// 要取数的派生经 `headless/read-models` 的读模型 hook 取已算好的值；纯参数入的校验 / 投影 / 格式化经 `/shell` 门的
// 普通函数（公式留 domain）；测试摆设走 `/testing`。
// **web JSX 表单（DepositForm / WithdrawForm）已回壳 apps/web/src/app/funding/**——context 内零 JSX。
// 本门传递闭包零 web UI 栈（@sigla/uikit / react-dom / react-copy-to-clipboard），headless-purity 探针强制纯净。
// Published Language 见 ./CONTEXT.md。
export type { FundsChannel, DepositIntent, WithdrawIntent } from "./domain/Transfer";
export type {
  CoreEvmGasValidation,
  CoreEvmTransferAmountValidation,
  CoreEvmTransferAsset,
  CoreEvmTransferAssetInput,
  CoreEvmTransferAvailability,
} from "./domain/CoreEvmTransferAsset";
export type {
  CoreEvmTransferBalances,
  CoreEvmTransferPreflight,
  CoreEvmTransferValidation,
} from "./application/CoreEvmTransferPreflight";

// Core Token Send（HyperCore 内部转账）：domain 守卫 / 前置检查门 / 执行器 / 编排 hook
export type {
  CoreTokenSendAmountIssue,
  CoreTokenSendAsset,
  CoreTokenSendAssetInput,
  CoreTokenSendLeg,
  CoreTokenSendSpotAsset,
} from "./domain/core-token-send/CoreTokenSendAsset";
export type { CoreTokenSendDestinationIssue } from "./domain/core-token-send/coreTokenSendDestination";
export type {
  CoreTokenSendLedgerUpdate,
  RecentCoreTokenSendDestination,
  RecentCoreTokenSendDestinationOptions,
} from "./domain/core-token-send/CoreTokenSendHistory";
export type {
  CoreTokenSendGate,
  DestinationPreTransferCheck,
} from "./domain/core-token-send/coreTokenSendGate";
export type {
  CoreTokenSendExchange,
  CoreTokenSendResult,
  ExecuteCoreTokenSendParams,
} from "./infrastructure/core-token-send/CoreTokenSendExecutor";
export type { PreTransferCheckClient } from "./infrastructure/core-token-send/PreTransferCheckReader";
export type {
  CoreTokenSendHistoryClient,
  CoreTokenSendSubAccountClient,
} from "./infrastructure/core-token-send/CoreTokenSendHistoryReader";
export type {
  HyperUnitConfiguration,
  HyperUnitProtocolReferences,
} from "./infrastructure/core-token-send/HyperUnitProtocolReader";
export { useCoreTokenSend } from "./headless/hooks/useCoreTokenSend";
export type {
  CoreTokenSendConfirmation,
  CoreTokenSendControl,
  CoreTokenSendOutcome,
  CoreTokenSendStatus,
  CoreTokenSendVars,
  UseCoreTokenSendOptions,
} from "./headless/hooks/useCoreTokenSend";

// 资金写错误的闭合、安全用户语义（壳映射固定文案，不透传上游字符串）
export type { FundingErrorKind } from "./application/fundingError";
export type { WithdrawRejection } from "./application/withdrawRejection";
export type { FundingErrorReading } from "./application/views/fundingErrorReading";

// Deposit 金额换算 / 校验（domain）
export type { DepositAmountIssue } from "./domain/deposit/depositAmount";
export type { PendingEvmTransaction } from "./infrastructure/deposit/ownAccountDepositTransaction";
export type {
  CctpFundingRoute,
  FundingRoute,
  FundingRouteId,
  FundingRouteNetworkConfig,
  HyperEvmFundingRoute,
  LegacyFundingRoute,
} from "./domain/FundingRoute";
// USDC 默认路线听 HL usdcRouting（ADR-0145），supersede 静态 CCTP 开关。
export type { UsdcRouting, UsdcRoutingWire } from "./domain/usdcRouting";
export type { UsdcRoutingClient } from "./infrastructure/UsdcRoutingReader";
export { useUsdcRouting } from "./headless/hooks/useUsdcRouting";

// Funding Route 报价与表单裁决：费用 / 最低额 / 净到账 / 提交门只判一次（两壳只格式化）
export type {
  FundingAmountVerdict,
  FundingRouteQuote,
} from "./domain/funding-quote/fundingRouteQuote";
export type {
  DepositArrivalReadiness,
  FundingAmountPercent,
  FundingAmountPresets,
} from "./application/views/fundingAmountRules";

// 资金能力 capability（SIGLA-294）：弹窗可用资产 / 链 / 形态的唯一来源，默认拒绝。
export type {
  FundingCapability,
  FundingCapabilityFee,
  FundingCapabilityForm,
  FundingCapabilityKind,
  FundingCapabilityRejection,
  FundingCapabilityRejectionReason,
  FundingCapabilityResolution,
  FundingChain,
  FundingDirection,
  UnitCoreToken,
} from "./domain/funding-capability/FundingCapability";
export type {
  FundingCapabilityManifestEntry,
  FundingVendorCapabilityKind,
} from "./domain/funding-capability/fundingCapabilityManifest";
export type {
  FundingCapabilityInput,
  FundingVendorAuthorization,
  FundingVendorQuote,
  FundingVendorQuotes,
  UsdtSwapRelease,
} from "./domain/funding-capability/resolveFundingCapabilities";
export {
  useFundingCapabilities,
  type UseFundingCapabilitiesOptions,
  type UseFundingCapabilitiesResult,
} from "./headless/hooks/useFundingCapabilities";
export type {
  FundingAssetOption,
  FundingCapabilitySelectionInput,
  ResolvedFundingCapabilitySelection,
} from "./domain/funding-capability/selectFundingCapability";
export {
  useFundingCapabilitySelection,
  type FundingCapabilitySelection,
  type UseFundingCapabilitySelectionOptions,
} from "./headless/hooks/useFundingCapabilitySelection";

// Spot 读模型 → funds 资产的结构适配（funds 不依赖 spot：壳把 spot 读原样喂进来，口径归这里）
export type {
  HyperCoreSpotBalanceRow,
  HyperCoreSpotToken,
} from "./domain/hypercore-spot/hyperCoreSpotToken";
// Send / EVM Transfer 资产构造、可用性与下拉估值（SIGLA-1293：口径同 `@sigla/spot` 的 USDC Value）；函数经 `/shell`
export type {
  CoreEvmTransferAssetOption,
  CoreEvmTransferAssetOptionsInput,
  CoreTokenSendCoinOption,
  CoreTokenSendCoinOptionsInput,
  HyperCoreSpotOptionBalance,
  LinkedCoreEvmTransferAssetsInput,
} from "./application/hypercore-spot/hyperCoreSpotAssetOptions";

// Unit 第三方桥：地址（信任对齐官方，不验签，ADR-0146）+ operation 生命周期 + ACL
export type { UnitGeneratedAddress } from "./domain/unit/UnitGeneratedAddress";
export type {
  UnitOperationFilter,
  UnitOperationPhase,
  UnitOperationRecord,
} from "./domain/unit/UnitOperation";
// Unit 收款安全须知：地址展示 / 导出必须随附的资产 / 链 / 最小额 + 资产专属风险（SIGLA-914）
export type {
  UnitDepositAssetRisk,
  UnitDepositSafetyNotice,
} from "./domain/unit/unitDepositSafetyNotice";
export type {
  UnitAddressRequest,
  UnitTextGetter,
} from "./infrastructure/unit/HyperUnitCapabilityReader";
export type { UnitVendorConfig } from "./infrastructure/unit/unitVendorConfig";
export {
  useUnitDepositAddress,
  type UnitDepositAddressState,
  type UseUnitDepositAddressOptions,
} from "./headless/hooks/useUnitDepositAddress";

// Unit 提现目的地地址格式校验（SIGLA-876 AC1）
export type {
  UnitWithdrawChainFamily,
  UnitWithdrawDestinationIssue,
  UnitWithdrawDestinationNotice,
} from "./domain/unit/unitWithdrawDestination";
// Unit 提现 spot token 解析：按当前网络 wrapped token 的 tokenId 匹配实时元数据（SIGLA-924）
export type {
  UnitWithdrawBalanceStatus,
  UnitWithdrawSpotAsset,
  UnitWithdrawSpotAssetState,
  UnitWithdrawSpotBalance,
  UnitWithdrawSpotBalanceRead,
  UnitWithdrawSpotTokenMetadata,
} from "./domain/unit/unitWithdrawSpotAsset";
// Unit 提现金额校验（含 capability 最小额，SIGLA-877）
export type { UnitWithdrawAmountIssue } from "./domain/unit/unitWithdrawAmount";
// Unit 提现执行（`spotSend`，SIGLA-876 AC2/AC3）
export type {
  ExecuteUnitWithdrawParams,
  UnitWithdrawExchange,
  UnitWithdrawResult,
} from "./infrastructure/unit/UnitWithdrawExecutor";
export {
  useUnitWithdrawAddress,
  type UnitWithdrawAddressState,
  type UseUnitWithdrawAddressOptions,
} from "./headless/hooks/useUnitWithdrawAddress";
export {
  useUnitWithdraw,
  type UnitWithdrawVars,
  type UseUnitWithdrawOptions,
} from "./headless/hooks/useUnitWithdraw";
// Unit 收款卡片读模型：在途充值跟踪（提现表单校验 / 签名金额、收款安全须知等纯投影经 `/shell`）
export {
  useTrackedUnitDeposit,
  type TrackedUnitDeposit,
  type UseTrackedUnitDepositOptions,
} from "./headless/read-models/useTrackedUnitDeposit";
export type {
  UnitWithdrawFormInput,
  UnitWithdrawFormView,
} from "./application/views/unitFundingView";

// USDT 兑换充值（LI.FI USDT→USDC 再走默认 USDC deposit route，仅 mainnet，SIGLA-879）
export type {
  UsdtSwapDepositFailure,
  UsdtSwapDepositPhase,
  UsdtSwapDepositProgress,
  UsdtSwapStep,
  UsdtSwapStepStatus,
} from "./domain/usdt-swap/UsdtSwapDepositProgress";
export type { UsdtSwapQuote } from "./domain/usdt-swap/UsdtSwapQuote";
export type { UsdtSwapAmountIssue } from "./domain/usdt-swap/usdtSwapAmount";
export {
  useUsdtSwapDeposit,
  type UsdtSwapDepositControl,
  type UsdtSwapQuoteStatus,
  type UseUsdtSwapDepositOptions,
} from "./headless/hooks/useUsdtSwapDeposit";

// 壳注入的 Deposit 钱包 capability
export type {
  DepositWallet,
  DepositWalletProvider,
} from "./infrastructure/deposit/DepositExecutor";

// Withdraw 金额校验 / 派生（domain）
export type { WithdrawAmountIssue } from "./domain/withdraw/withdrawAmount";
export type {
  WithdrawSubmissionDisposition,
  WithdrawWriteFailureKind,
} from "./domain/withdraw/WithdrawError";

// Perps ⇄ Spot 内部划转金额校验（domain）
export type {
  InternalTransferAmountIssue,
  InternalTransferBalances,
} from "./domain/internalTransferAmount";
export type { InternalTransferDirection } from "./infrastructure/InternalTransferExecutor";
export type { InternalTransferFormView } from "./application/views/internalTransferForm";

// 壳注入的 Funds 签名 capability；reader / executor / runner 均为 context implementation。
export type { FundsActionWallet } from "./infrastructure/FundsExchangeClient";
export type { CoreEvmTransferGateBlock } from "./application/CoreEvmTransferRunner";
export { useCoreEvmTransfer } from "./headless/hooks/useCoreEvmTransfer";
export type {
  CoreEvmTransferControl,
  CoreEvmTransferResult,
  CoreEvmTransferSubmitFailure,
  UseCoreEvmTransferOptions,
} from "./headless/hooks/useCoreEvmTransfer";
// 账户内划转流程（ADR-0238）：检测由壳在常驻位置挂一份 watch；弹窗 / sheet 经 `useCoreEvmTransfer().flow` 读。
export { useCoreEvmTransferFlowWatch } from "./headless/hooks/core-evm-transfer-flow/useCoreEvmTransferFlow";
export type { CoreEvmTransferFlowView } from "./headless/hooks/core-evm-transfer-flow/useCoreEvmTransferFlow";
export type {
  CoreEvmTransferDirection,
  CoreEvmTransferFlowPhase,
} from "./domain/core-evm-transfer-flow/CoreEvmTransferFlow";
export { useCoreEvmTransferFlowHydrated } from "./headless/stores/coreEvmTransferFlowStore";
// EVM Transfer 下拉估值的 EVM 侧余额批量读（SIGLA-1293）：一次 multicall 代替逐项 RPC。
export {
  useHyperEvmBalancesBatch,
  type UseHyperEvmBalancesBatchResult,
} from "./headless/hooks/useHyperEvmBalancesBatch";
export type { WithdrawProgress } from "./infrastructure/withdraw/WithdrawExecutor";

// 提现目的地址（ADR-0160）：内嵌钱包 Arbitrum route 用户填写的地址——格式 / 协议地址校验、自身 master 拦截、
// 制裁闸查询、上次用过的地址（预填）
export type {
  WithdrawDestinationIssue,
  WithdrawDestinationNetwork,
} from "./domain/withdraw/withdrawDestination";
export type { WithdrawDestinationScreening } from "./domain/withdraw/withdrawDestinationScreening";
export {
  useWithdrawDestinationScreening,
  type UseWithdrawDestinationScreeningOptions,
  type WithdrawDestinationScreeningState,
  type WithdrawDestinationScreeningStatus,
} from "./headless/hooks/withdrawal-flow/useWithdrawDestinationScreening";
export { useLastWithdrawDestination } from "./headless/stores/withdrawDestinationMemoryStore";
export {
  useWithdrawDestinationEntry,
  type WithdrawDestinationEntry,
  type WithdrawDestinationMode,
} from "./headless/hooks/withdrawal-flow/useWithdrawDestinationEntry";

// USDC 提现会话（CCTP / Legacy）：报价、mode-aware 上限、守卫提交、进度与必填的写后回读；两壳宿主唯一入口
export {
  useUsdcWithdraw,
  type UsdcWithdraw,
  type UseUsdcWithdrawOptions,
  type WithdrawableAccount,
} from "./headless/hooks/withdrawal-flow/useUsdcWithdraw";
export type { WithdrawVars } from "./headless/hooks/withdrawal-flow/useWithdraw";
// HyperEVM route 提现 mutation hook（ADR-0159）：签名前过提交前闸，生命周期写 Withdrawal Flow
export {
  useHyperEvmWithdraw,
  type HyperEvmWithdrawSubmission,
  type UseHyperEvmWithdrawOptions,
} from "./headless/hooks/withdrawal-flow/useHyperEvmWithdraw";
export type { HyperEvmWithdrawalGateBlock } from "./domain/withdraw/hyperEvmWithdrawalGate";
export {
  useInternalTransfer,
  type InternalTransferVars,
} from "./headless/hooks/useInternalTransfer";

// 钱包 USDC 链上余额（充值 MAX 数据源）
export {
  useWalletUsdcBalance,
  type UseWalletUsdcBalanceOptions,
} from "./headless/hooks/useWalletUsdcBalance";

// 钱包 Arbitrum 原生 ETH 余额（embedded 自动桥 gas 数据源）
export {
  useWalletNativeBalance,
  type UseWalletNativeBalanceOptions,
} from "./headless/hooks/useWalletNativeBalance";

// embedded「地址 + 到账自动桥」充值 hook（ADR-0043 B1）
export {
  useEmbeddedAutoDeposit,
  type UseEmbeddedAutoDepositOptions,
  type UseEmbeddedAutoDepositResult,
} from "./headless/hooks/useEmbeddedAutoDeposit";
export type { AutoDepositArmingInput, AutoDepositPhase } from "./headless/hooks/autoDepositState";
export {
  useAutoDepositArming,
  type AutoDepositArming,
} from "./headless/hooks/useAutoDepositArming";

// Deposit mutation hook（ui）
export { useDeposit, type UseDepositOptions } from "./headless/hooks/deposit-flow/useDeposit";
export {
  useHyperEvmDeposit,
  type UseHyperEvmDepositOptions,
} from "./headless/hooks/deposit-flow/useHyperEvmDeposit";
export { useCctpDepositFee } from "./headless/hooks/useCctpDepositFee";

// Deposit Flow（ADR-0155 / ADR-0158）：提交后活过弹窗的充值流程，到账判据 = HL 账本条目（非 equity）。
export type {
  DepositFlowCreditEta,
  DepositFlowOrigin,
  DepositFlowPhase,
  DepositFlowRouteId,
  DepositFlowSigningStep,
  DepositFlowSourceNetwork,
} from "./domain/deposit-flow/DepositFlow";
export type { CreditDestination } from "./domain/deposit-flow/creditDestination";
export {
  useDepositFlow,
  type DepositFlowControl,
  type DepositFlowView,
} from "./headless/hooks/deposit-flow/useDepositFlow";
export { useDepositFlowHydrated } from "./headless/stores/depositFlowStore";
export { useWithdrawalFlowHydrated } from "./headless/stores/withdrawalFlowStore";
export { bindFundsDeviceStorage } from "./headless/stores/bindFundsDeviceStorage";

// Withdrawal Flow（ADR-0156、ADR-0159）：提交后活过弹窗的提现流程，到账判据 = 目标链（Arbitrum / HyperEVM）实际入账。
export type {
  WithdrawalConfirmingEta,
  WithdrawalFlowArrivalEta,
  WithdrawalFlowFee,
  WithdrawalFlowPhase,
  WithdrawalFlowUnverifiedReason,
  WithdrawalFlowRouteId,
  WithdrawalFlowTargetNetwork,
  WithdrawalSigningStep,
} from "./domain/withdrawal-flow/WithdrawalFlow";
export {
  useWithdrawalFlow,
  useWithdrawalFlowView,
  type WithdrawalFlowControl,
  type WithdrawalFlowView,
} from "./headless/hooks/withdrawal-flow/useWithdrawalFlow";
export type { FundsDeviceStorage } from "./headless/stores/fundsDeviceStorage";

// 出入金会话（两壳唯一编排）：渲染分支、重置规则、自动桥阻断门；perps / spot / portfolio 读经端口注入
export type {
  FundsAccountSources,
  FundsAccountSummaryRead,
  FundsHyperEvmSources,
  FundsSourcesDemand,
  HyperEvmRouteBalances,
} from "./headless/hooks/funds-session/fundsAccountSources";
export {
  useWithdrawSession,
  type HyperEvmWithdrawMutation,
  type SettledWithdrawalFlowView,
  type UseWithdrawSessionOptions,
  type WithdrawSession,
  type WithdrawSessionActions,
  type WithdrawSessionView,
} from "./headless/hooks/withdrawal-flow/useWithdrawSession";
export {
  useDepositSession,
  type DepositMutation,
  type DepositSession,
  type DepositSessionActions,
  type DepositSessionView,
  type HyperEvmDepositMutation,
  type SettledDepositFlowView,
  type UseDepositSessionOptions,
} from "./headless/hooks/deposit-flow/useDepositSession";

// 壳注入的 funds runtime（HL WS 单连接 + info client，ADR-0135）
export { fundsRuntimeSlot } from "./headless/providers/fundsRuntimeSlot";
export type { FundsInfoClient, FundsIo } from "./headless/providers/fundsIo";
export {
  createFundsRuntime,
  type FundsLedgerSource,
  type FundsRuntime,
  type WithdrawalArrivalSource,
  type FundsRuntimeDeps,
} from "./headless/providers/fundsRuntime";

// @sigla/account — Account & Authorization 上游 Supplier context 的 **纯 headless `.` 出口门**（ADR-0049）。
//
// 平台中立 Published Language（apps/web + apps/mobile 共同消费，RN/Hermes 可直接消费）：
// TradingSigner 签名契约 + 交易就绪中性原语 + 登录会话（AuthSession/SessionState，ADR-0055）。
// web JSX View / 会话接线在 `apps/web/src`，门控判定由本门统一发布（ADR-0049/0055）。`.` 的平台中立性由
// headless-purity 探针强制：`.` 图里出现任一 web 栈依赖即 CI 红。Published Language 全貌见 ./CONTEXT.md。
//
// 本门只出类型、`use*` hook 与 `*Provider`（ADR-0323 §5）。纯函数 / 装配工厂 / 错误类：壳的非渲染代码
// 走 `/shell`，其它 context 的生产代码与 Worker 走 `/server`，测试摆设走 `/testing`。

// TradingSigner 契约（每 (账户, agent) 一份，registry 持有；经 useTradingSigner 读，ADR-0323 §4）
export type { TradingSigner } from "./TradingSigner";

// provider → SigningWallet / 中性 viem WalletClient / 链上交易（工厂经 `/shell` / `/server`）。
export type {
  Eip1193RequestProvider,
  ViemAgentWalletOptions,
} from "./infrastructure/viemAgentWallet";
export type { ViemWalletClientOptions } from "./infrastructure/viemWalletClient";
export type {
  EvmTransactionRequest,
  SendEvmTransactionParams,
} from "./infrastructure/sendEvmTransaction";
export type { WalletErrorKind } from "./domain/walletError";
export type {
  LocalWalletSourceOptions,
  LocalWalletTransactionRequest,
} from "./infrastructure/localWalletSource";

// 交易就绪原语（两壳同形部分，架构审查 #2）：6 态共享词汇 TradingGateKind + 中性 hook useApprovalRunner
// （拥有 step 进度，授权能力由各壳注入）。
// `TradingIntentGate` / `toTradingIntentGate` / `deriveTradingIntentGate` / `useTradingIntentGate`
// **刻意不出门**（ADR-0108 决策 3）：它们带着 `canAttempt` / `canSubmit`，出门就等于把门裁决还给壳。
// 壳只拿 kind（`useTradingWriteIntent().gateKind`、`useSessionTradingGateKind`），判据折在成品动作里。
export type { TradingGateKind } from "./domain/tradingReadiness";
export { useApprovalRunner } from "./headless/hooks/useApprovalRunner";
export type { ApprovalCapability, ApprovalRunner } from "./headless/hooks/useApprovalRunner";
export { useSessionTradingGateKind } from "./headless/hooks/useSessionTradingGateKind";

// ── 登录会话（AuthSession，ADR-0055：onboarding 编排自 hyperliquid-auth 归位）────────────
export type {
  AccessKey,
  AccessList,
  AccessRevocation,
  AccessRevokers,
} from "./domain/api-wallets/access";
export type {
  ApiWallet,
  ApiWalletChainEntry,
  ApiWalletComputerSession,
  ApiWalletDeviceSession,
  ApiWalletOwner,
  ApiWalletOwnerKind,
  ApiWalletRevocation,
} from "./domain/api-wallets/apiWallets";
export type {
  ApprovalStep,
  ChainReadiness,
  ChainReadinessInputs,
  ExtraAgentInfo,
  SessionState,
  SessionStateKind,
  UserRole,
  WrongRoleKind,
} from "./domain/onboarding";

// AuthSession 唯一真聚合：壳层输入适配（setInputs）+ 快照订阅（useAuthSession）
export type {
  AuthCommandState,
  AuthSession,
  AuthSessionDeps,
  AuthSessionSnapshot,
  AuthSessionScheduler,
  EnableTradingState,
} from "./application/AuthSession";
export type {
  AuthSessionInputs,
  BotAgentApprovalBatch,
  BotAgentApprovalSignatures,
  CctpDepositRequest,
  EthereumProviderLike,
  NativeConfirmation,
  OnboardingExchange,
  OnboardingExchangeFactory,
  OnboardingInfoSource,
  SessionWallet,
} from "./application/authPorts";
// 已保存账户（ADR-0173 决策 1/2）：列表规则在 domain，注册表 + 存储 port 在 application，KV 适配器在壳。
export type {
  AddSavedAccountOutcome,
  HideSavedAccountOutcome,
  SavedAccount,
  SavedAccountEntry,
  SavedAccounts,
} from "./domain/saved-accounts/savedAccount";
// 上限 / 来源能力的投影形状（投影函数经 `/shell`）。
export type {
  SavedAccountCapabilities,
  SavedAccountRules,
} from "./application/views/savedAccountsView";
// 账户来源（ADR-0177 / ADR-0182 决策 1，SIGLA-2077 修订为二元）：判别联合；能力经谓词 / 读模型读，不拿判别值自判。
export type { AccountSource, AccountSourceKind } from "./domain/saved-accounts/accountSource";
// 资金入口硬门 + 入金路径分流（SIGLA-1483）：备份未完成弹回备份屏、按来源谓词列路径。
export type {
  ReceiveAccess,
  ReceiveAccessInput,
  ReceiveRoute,
} from "./domain/saved-accounts/receiveAccess";
// 按账户来源产 master 签名器的 port（ADR-0177）；`local` 适配器在壳。产出的 master 直接作 `AuthSessionInputs.masterWallet`。
export type {
  MasterSignerAdapters,
  MasterSignerProvider,
  MasterSignerRequest,
} from "./application/master-signing/masterSignerProvider";
export type {
  SavedAccountRegistry,
  SavedAccountRegistryDeps,
  SavedAccountStore,
} from "./application/saved-accounts/savedAccountRegistry";
// 账户切换命令（ADR-0173 决策 5）：唯一编排点。
export type {
  AccountSwitcher,
  AccountSwitcherDeps,
  AccountSwitchFailureReason,
  AccountSwitchGate,
  AccountSwitchGateOptions,
  AccountSwitchGuards,
  AccountSwitchOutcome,
  AccountSwitchState,
  ChaseSessionsPort,
  CreateLocalWalletOutcome,
  DeleteLocalWalletOutcome,
  RestoreFromCloudOutcome,
  DeriveLocalAccountOutcome,
  ImportLocalWalletOutcome,
} from "./application/saved-accounts/accountSwitcher";
// 在途写动作计数（切换前置闸输入）：壳的写意图门把 captureReadiness 租约接到 begin() 上。
export type { InFlightWrites } from "./application/saved-accounts/inFlightWrites";
export type { WalletOperationPhase } from "./application/walletSigner";
// agent 从哪来的唯一 port（#110）；DEV 适配器在壳。
export type {
  AgentInvalidationContext,
  AgentSelectionContext,
  AgentSource,
} from "./application/agentSource";
// Web 持久层注入口（IndexedDB adapter，`idb-keyval` 只准进 apps/web）。
export type { RemovableAgentKeyStorage } from "./infrastructure/agent-keys/webCryptoAgentKeyCustody";
// 配对电脑（ADR-0207）：设备 agent（按设备会话落 IndexedDB，AES-GCM 包裹）+ 配对手机 master 签名器（custody `phone`）。
export type {
  CreateDeviceAgentSourceOptions,
  DeviceAgentSlot,
} from "./infrastructure/agent-keys/deviceAgentSource";
export type {
  PhoneMasterWalletOptions,
  PhoneSignatureRequester,
} from "./infrastructure/phone-signer/phoneMasterWallet";
// mobile（ADR-0177）：wallet 密钥金库里的 key → SessionWallet——master 确认档（原生确认面 + 原子批签，SIGLA-1504）
// 与 agent 静默档各一个工厂，以及每 (master, network) 一把静默档 agent 的 AgentSource；壳只注入金库与槽位索引（本机 KV）。
export type { VaultSessionWalletOptions } from "./infrastructure/key-vault/vaultSessionWallet";
// 只签不发的 approveAgent（SIGLA-1828，ADR-0188 §2.4 步骤 3）：Sigla Bot 委托授权的手机端，不经 AuthSession / AgentSource。
export type {
  AgentApprovalGrant,
  SignAgentApprovalDeps,
  SignAgentApprovalResult,
  SignedAgentApproval,
} from "./application/master-signing/signAgentApproval";
export type {
  VaultMasterWalletOptions,
  VaultTransactionGateway,
} from "./infrastructure/key-vault/vaultMasterWallet";
export type {
  AgentKeyIndex,
  CreateVaultAgentSourceOptions,
} from "./infrastructure/key-vault/vaultAgentKeyCustody";
export type { AgentKeyRecord } from "./infrastructure/localAgentKey";
// 钱包托管判别式的唯一读法（#107）：调用点读能力投影（`walletCapabilitiesOf` 经 `/shell`），禁裸比较 `custody`。
export type { WalletCustody } from "./domain/walletCapabilities";
export type { WalletCapabilities } from "./application/views/walletCapabilities";
export { useAuthSession } from "./headless/hooks/useAuthSession";
// 壳 auth adapter 经 `AccountSessionProvider` 下发会话值；`AccountContext` 本体不出门。
export {
  AccountSessionProvider,
  useAccountContext,
  useOptionalAccountContext,
} from "./headless/providers/accountContext";
export type { AccountContextValue } from "./headless/providers/accountContext";
export { useMasterAddress } from "./headless/hooks/useMasterAddress";
export { useAccountMode, useChangeAccountType } from "./headless/hooks/useAccountMode";
export { useTradingSigner, useTradingSignerStatus } from "./headless/hooks/useTradingSigner";
export type { TradingSignerStatus } from "./application/TradingSignerRegistry";
export { useOrderBuilderFee } from "./headless/hooks/useOrderBuilderFee";
export type { BuilderFeeField } from "./domain/builderFee";
export { useTradingIdentity } from "./headless/hooks/useTradingIdentity";
// 交易写动作（ADR-0108）：写路径的唯一生产 interface + 确认框宿主（折叠工厂经 `/server` 给各交易 context）。
// 各交易 context 用工厂把每个写按钮包成成品动作（各自 headless/actions/），壳只消费成品。
export type {
  TradingWriteAction,
  WriteActionVerdict,
  WriteBlockReason,
  WriteRunAbortReason,
  WriteRunOutcome,
} from "./domain/trading-write/tradingWriteAction";
export { useTradingWriteAction } from "./headless/hooks/useTradingWriteAction";
export { useUnconfirmedWrite } from "./headless/hooks/useUnconfirmedWrite";
export type { UnconfirmedWrite } from "./headless/hooks/useUnconfirmedWrite";
export type {
  TradingWriteActionInput,
  WriteConfirmation,
} from "./headless/hooks/useTradingWriteAction";
export { useTradingWriteEntryAction } from "./headless/hooks/useTradingWriteEntryAction";
// 交易写回执（ADR-0187）：信封 + 授权类拒单识别（domain）+ effect 执行器（headless，两壳共用）。
// code 闭合集与分类器归各交易 context；壳只 `present(receipt)`，不自判状态、不自识 builder / agent 拒单。
// ADR-0204：处置（status → close / retry / verify）与终局（finality）也归信封；壳只执行不判定。
export type {
  AuthorizationRejectCodes,
  TradingWriteEffect,
  TradingWriteFinality,
  TradingWriteReceipt,
  TradingWriteReceiptStatus,
  TradingWriteTone,
  WriteReceiptDisposition,
} from "./domain/trading-write/tradingWriteReceipt";
// 未决写尝试（ADR-0204 决策 3 / ADR-0215）：`unknown` 后按写目标锁到回读出结论或用户确认已核实；
// 会话内、按账户隔离；账本记录带身份的尝试，结案只解自己。
export type {
  UnresolvedAttemptHandle,
  UnresolvedAttemptIdentity,
  UnresolvedAttemptLedger,
} from "./application/UnresolvedWriteAttempts";
// 交易写编排（ADR-0215）：预检 / 失败三分 / 签名者 / 未决登记与后台回读收口一处，context 只交
// 写目标、提交、分类器与回读。
export type {
  FailureClassifier,
  TrackedWrite,
  TradingWriter,
  UnresolvedAttemptFollowUp,
  UnresolvedAttemptTracking,
  WriteSettlement,
} from "./application/trackedWrite";
export {
  useUnresolvedWriteAttempt,
  useUnresolvedWriteAttemptStore,
} from "./headless/hooks/useUnresolvedWriteAttempt";
export type { UnresolvedWriteAttemptControl } from "./headless/hooks/useUnresolvedWriteAttempt";
export { useTradingWriteEffectRunner } from "./headless/hooks/useTradingWriteEffectRunner";
export { useWriteConfirmationHost } from "./headless/hooks/useWriteConfirmationHost";
export type { WriteConfirmationHost } from "./headless/hooks/useWriteConfirmationHost";
export { useRequiredWriteConfirmationAction } from "./headless/hooks/useRequiredWriteConfirmationAction";
export type { RequiredWriteConfirmationAction } from "./headless/hooks/useRequiredWriteConfirmationAction";
export type {
  AccountAbstractionMode,
  AccountType,
  UserAbstractionTarget,
} from "./domain/accountAbstraction";
// Account Type 切换前置条件（SIGLA-1016）：不做客户端预拦截，L1 拒单后归类，并按起点 → 目标说出需满足的条件。
export type {
  AccountTypeSwitchRejectKind,
  AccountTypeSwitchRequirement,
} from "./domain/accountTypeSwitch";
export { useEnableTrading } from "./headless/hooks/useEnableTrading";
export type { EnableTradingFlow, EnableTradingStep } from "./headless/hooks/useEnableTrading";
export { useEnableTradingExplainer } from "./headless/hooks/useEnableTradingExplainer";
export type {
  EnableTradingExplainerControl,
  EnableTradingExplainerProps,
} from "./headless/hooks/useEnableTradingExplainer";
export { TradingWriteIntentProvider } from "./headless/providers/TradingWriteIntentProvider";
export {
  TradingWriteIntentAdapterProvider,
  useRequestEnableTrading,
  useTradingGateKind,
  useTradingWriteIntent,
} from "./headless/providers/tradingWriteIntentContext";
export type { TradingWriteIntentControl } from "./headless/providers/tradingWriteIntentContext";

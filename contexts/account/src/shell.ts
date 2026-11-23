/**
 * Account context 的 `/shell` 门：壳（apps/web / apps/mobile / apps/desktop）**非渲染代码**专用的
 * React-free 消费面（无 React / zustand / web 栈，`arch-headless-purity` 机检，与 `/server` 同污染规格）。
 *
 * 消费方（ADR-0323 §5）：
 * - boot / 装配工厂：auth 会话、已保存账户注册表与切换命令、web 设备 agent / mobile 金库 agent 的密钥托管。
 * - 纯参数入、纯值出的投影（渲染期与回调都能调）：回执处置、门挡下原因、钱包错误分类 / 托管能力、
 *   Account Type 与余额口径、已保存账户规则与能力、跨市场写动作合成。
 * - 壳要 `instanceof` 的错误类。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 hook）；Worker 实现（走 `/server`）；零消费者的名字（本门不是第二个胖包根）。
 */
// builder 字段策略单点（mobile 配对手机签 approveBuilderFee 的字段口径与下单共用）。
export { builderFeeField } from "./domain/builderFee";

// —— 交易写回执 / 门挡下原因（ADR-0204 / ADR-0215）：提交回调里关 / 留窗、讲挡下原因 ——
export {
  abortBlockReason,
  combineTradingWriteActions,
} from "./domain/trading-write/tradingWriteAction";
export { writeReceiptDisposition } from "./domain/trading-write/tradingWriteReceipt";
export { writeReceiptDispositionOf } from "./application/views/writeReceiptDisposition";

// —— 账户模式（ADR-0009）：账户类型、统一余额口径、划转入口 / CTA 是否出现 ——
export { accountTypeOf, usesUnifiedBalance } from "./application/views/accountModeView";
export {
  isPerpsSpotTransferVisible,
  isTransferToPerpsCtaVisible,
} from "./domain/accountAbstraction";

// Account Type 切换拒单（SIGLA-1016）：壳在提交失败回调里按起点 → 目标说出需满足的条件。
export {
  accountTypeSwitchRequirements,
  AccountTypeSwitchRejectedError,
} from "./domain/accountTypeSwitch";

// —— 钱包错误分类（失败回调走 `classifyWalletError`；可空的当前错误走 `walletErrorKindOf`）——
export {
  classifyWalletError,
  isDeviceWithoutPasscode,
  isSigningPolicyRejected,
  isVaultAuthenticationFailed,
} from "./domain/walletError";
export { walletErrorKindOf } from "./application/views/walletErrorKind";
// 托管能力：单个意图谓词，或整份能力投影（没有钱包 = 全假）。
export { needsChainSwitch } from "./domain/walletCapabilities";
export { walletCapabilitiesOf } from "./application/views/walletCapabilities";

// —— provider → 中性 viem WalletClient（web Polymarket 签名）——
export { createViemWalletClient } from "./infrastructure/viemWalletClient";
export { ensureViemChain } from "./infrastructure/ensureViemChain";
// 私钥 → 本地签名 SessionWallet：web DEV 自动登录用。
export { createLocalWalletSource } from "./infrastructure/localWalletSource";

// —— 登录会话装配（ADR-0055）：AuthSession 唯一真聚合 + 默认 agent 名 ——
export { createAuthSession } from "./application/AuthSession";
export { DEFAULT_AGENT_NAME, MOBILE_AGENT_NAME } from "./domain/agentAuthorization";

// —— 已保存账户（ADR-0173 / ADR-0177 / ADR-0183）：注册表 + 切换命令 + 在途写计数 + 来源谓词 ——
export {
  activeSavedAccount,
  canHideSavedAccount,
  visibleSavedAccounts,
} from "./domain/saved-accounts/savedAccount";
export { canHoldAgent, canSignMaster } from "./domain/saved-accounts/accountSource";
export {
  accountsAwaitingCloudBackup,
  cloudBackupAccounts,
} from "./application/saved-accounts/cloudBackupAccounts";
// 上限 / 来源能力 / 派生默认名 / 资金入口硬门（SIGLA-1483）的投影。
export {
  activeReceiveAccessOf,
  derivedAccountNameOf,
  SAVED_ACCOUNT_RULES,
  savedAccountCapabilitiesOf,
} from "./application/views/savedAccountsView";
export { createSavedAccountRegistry } from "./application/saved-accounts/savedAccountRegistry";
export {
  AccountSwitchError,
  createAccountSwitcher,
} from "./application/saved-accounts/accountSwitcher";
export { createInFlightWrites } from "./application/saved-accounts/inFlightWrites";
// 按账户来源产 master 签名器的 port（ADR-0177）；`local` 适配器在壳。
export { createMasterSignerProvider } from "./application/master-signing/masterSignerProvider";

// —— API wallets / Access（SIGLA-2075）：链上 extraAgents × 本机 agent × 设备会话 ——
export { accessListOf, revokeAccessKey } from "./domain/api-wallets/access";
export {
  apiWalletRemovalName,
  apiWalletRevocation,
  apiWalletsOf,
} from "./domain/api-wallets/apiWallets";

// —— agent 密钥托管（ADR-0207 / ADR-0210 §4）：web 设备 agent（IndexedDB / 桌面 safeStorage）——
export {
  createEncryptedAgentKey,
  decryptAgentPrivateKeyWith,
  isAgentKeyRecord,
} from "./infrastructure/localAgentKey";
export {
  clearDeviceAgentKeyWith,
  createDetachedDeviceAgentKey,
  createDeviceAgentSourceWith,
  persistDeviceAgentKeyWith,
} from "./infrastructure/agent-keys/deviceAgentSource";
// 配对手机 master 签名器（custody `phone`）。
export { createPhoneMasterWallet } from "./infrastructure/phone-signer/phoneMasterWallet";

// —— mobile 金库（ADR-0177）：master 确认档 / 静默档 agent 的 AgentSource / 交易链端口 ——
export { createVaultMasterWallet } from "./infrastructure/key-vault/vaultMasterWallet";
export { createViemVaultTransactionGateway } from "./infrastructure/key-vault/viemVaultTransactionGateway";
export {
  createVaultAgentSourceWith,
  forgetVaultAgentKeysWith,
} from "./infrastructure/key-vault/vaultAgentKeyCustody";

// —— 干跑 SDK 截取 user-signed action（ADR-0207）+ 只签不发的 approveAgent ——
export { captureUserSignedAction } from "./application/master-signing/presignedUserAction";
export { signAgentApproval } from "./application/master-signing/signAgentApproval";

// —— 用户自签写动作「结果未确认」文案（超时 / 断线后可能已受理，禁一键重发；SIGLA-1398）——
export { unconfirmedWriteText } from "./headless/feedback/unconfirmedWriteText";

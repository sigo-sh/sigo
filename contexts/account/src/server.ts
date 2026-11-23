/**
 * Account context 的 `/server` 门：React-free 消费面（无 React / zustand / runtime-registry）。
 *
 * 消费方两类（ADR-0323 §4 / §5）：
 * - Worker 壳：builder 字段策略单点（bot 下单与客户端共用同一判据）。
 * - 其它 context 的生产代码：交易写编排 / 回执 / 错误分类等纯函数（`.` 门只放 `use*` / `*Provider`，纯函数进不去）。
 *
 * 两壳（apps/web / apps/mobile / apps/desktop）的生产代码不吃本门：非渲染代码走 `/shell`，
 * 纯投影（`walletCapabilitiesOf`、`walletErrorKindOf`…）也走 `/shell`。
 */
export { builderFeeField } from "./domain/builderFee";
export type { BuilderFeeField, BuilderFeeIntent, BuilderFeeVenue } from "./domain/builderFee";

// —— 交易写动作 / 回执 / 未决写（ADR-0108 / ADR-0187 / ADR-0204 / ADR-0215）：各交易 context 的写路径 ——
export {
  createTradingWriteAction,
  lockUnresolvedVerdict,
} from "./domain/trading-write/tradingWriteAction";
export {
  classifyAuthorizationReject,
  notSentTradingWriteReceipt,
  rejectedTradingWriteReceipt,
} from "./domain/trading-write/tradingWriteReceipt";
export {
  runTrackedWrite,
  settleTradingWrite,
  trackUnresolvedAttempt,
} from "./application/trackedWrite";
// 账户模式读的缓存 key（perps 下单票据订阅它的缓存更新）。
export { ACCOUNT_MODE_QUERY_KEY } from "./infrastructure/accountModeQueryKey";
export { isUnifiedBalanceMode } from "./domain/accountAbstraction";

// —— 钱包错误分类（funds / perps / spot / outcome / prediction 的失败回调）——
export { classifyWalletError } from "./domain/walletError";
// 钱包托管能力谓词（#107）：其它 context 读意图谓词；两壳读能力投影走 `/shell` 的 `walletCapabilitiesOf`。
export {
  canSignOnChainTransactions,
  canSpendOutsideApp,
  signsSilently,
} from "./domain/walletCapabilities";

// —— provider → 链上交易（funds 执行器）——
export { sendEvmTransaction } from "./infrastructure/sendEvmTransaction";
export { ensureWalletChain } from "./infrastructure/ensureWalletChain";
// 私钥 → 本地签名 SessionWallet。
export { createLocalWalletSource } from "./infrastructure/localWalletSource";
export { createUncheckedWalletSigner } from "./application/walletSigner";

// —— 干跑 SDK 截取 user-signed action + 回放预签名钱包（ADR-0207 / ADR-0178）——
export {
  captureUserSignedAction,
  presignedSigningWallet,
} from "./application/master-signing/presignedUserAction";
export type { AccountAbstractionMode } from "./domain/accountAbstraction";

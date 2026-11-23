// `@sigla/billing/server`：apps/server 消费的门。无 React / 无 zustand。
// 加密预付通道用例（SIGLA-1932）在此导出；Stripe / Apple 处理器与对账归后续票（ADR-0236）；BILLING_DB 迁移在 apps/server/migrations/billing。

export * from "./domain/billing.types";
export * from "./domain/billingRules";
export * from "./domain/cryptoPrepay";
export * from "./domain/entitlement";
export * from "./domain/providerStatus";
export * from "./domain/allowanceGrant";
export {
  claimStarterAllowance,
  claimStarterDepositBonus,
  type StarterAllowanceDeps,
  type StarterDepositBonusDeps,
} from "./application/claimStarterAllowance";
export type { AllowanceGrantRepository, GrantClaim } from "./domain/allowanceGrantRepository";
export { createD1AllowanceGrantRepository } from "./infrastructure/d1/allowanceGrantRepository";
export {
  readSessionEntitlement,
  type SessionEntitlementProjection,
} from "./infrastructure/d1/sessionEntitlementReader";
export { fetchHlDepositLedger } from "./infrastructure/hl/hlDepositLedger";
export {
  CryptoOrderError,
  cryptoLedgerSource,
  maintainCryptoOrders,
  placeCryptoOrder,
  settleCryptoTransfer,
  syncCryptoLedger,
  type CryptoPrepayConfig,
  type CryptoPrepayDeps,
  type CryptoSettlementOutcome,
  type PlaceCryptoOrderCommand,
  type SettleCryptoTransferDeps,
  type SyncCryptoLedgerDeps,
} from "./application/cryptoPrepay";
export type {
  CryptoOrderReceipt,
  CryptoPrepayStore,
  CryptoPrice,
} from "./domain/cryptoPrepayStore";
export { createD1CryptoPrepayStore } from "./infrastructure/d1/cryptoPrepayStore";
export {
  decodeIncomingUsdc,
  fetchHlPaymentLedgerPage,
  HL_LEDGER_PAGE_LIMIT,
} from "./infrastructure/hl/hlPaymentLedger";

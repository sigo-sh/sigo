// `@sigla/billing` 的 `.` 门（两壳消费，纯 headless）：只发布 domain 类型（ADR-0323 §5）。
// 常量与纯函数（计费规则、加密预付、权益解析、渠道状态映射）只有服务端在用，走 `@sigla/billing/server`；
// 付费墙 / 订阅页的 headless hook 随接口票落地。

export type {
  EntitlementGrantSnapshot,
  EntitlementSource,
  FeatureKey,
  PaymentChannel,
  PlanKey,
  PlanRank,
  PlanSubscriptionSnapshot,
  PlanSubscriptionStatus,
  ProviderEventChannel,
  ProviderMode,
  ResolvedEntitlement,
  TransactionKind,
  CryptoOrderStatus,
} from "./domain/billing.types";
export type { CryptoUpgradeProration } from "./domain/billingRules";
export type {
  CryptoCreditPlan,
  CryptoNetwork,
  CryptoOrderCandidate,
  CryptoPaymentVerdict,
  CryptoPriceTerms,
  CryptoSubscriptionSnapshot,
  CryptoTransfer,
  PriceInterval,
} from "./domain/cryptoPrepay";
export type { AppleSubscriptionAction, StripeStatusProjection } from "./domain/providerStatus";
export type { AllowanceGrant, AllowanceGrantKind, LedgerTransfer } from "./domain/allowanceGrant";

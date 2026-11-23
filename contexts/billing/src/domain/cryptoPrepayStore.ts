import type {
  EntitlementGrantSnapshot,
  PlanRank,
  PlanSubscriptionSnapshot,
  ResolvedEntitlement,
} from "./billing.types";
import type {
  CryptoCreditPlan,
  CryptoNetwork,
  CryptoOrderCandidate,
  CryptoPriceTerms,
  CryptoSubscriptionSnapshot,
  CryptoTransfer,
} from "./cryptoPrepay";

/** 加密预付价格行（`prices` channel = crypto）。 */
export interface CryptoPrice extends CryptoPriceTerms {
  readonly active: boolean;
  readonly providerMode: "live" | "sandbox";
}

/** 下单回执 = 订单行本身（ADR-0236 修订 决策 20）。 */
export interface CryptoOrderReceipt {
  readonly orderId: string;
  readonly userId: string;
  readonly priceId: string;
  readonly network: CryptoNetwork;
  readonly asset: "USDC";
  readonly expectedAmount: string;
  readonly payToAddress: string;
  readonly status: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface NewCryptoOrder extends Omit<CryptoOrderReceipt, "status"> {
  readonly operationId: string;
  readonly payFromAddress: string;
}

/** 入账时用到的订阅上下文：占名额的那条加密订阅 + 它的价格 + 重算权益要的全集。 */
export interface CryptoCreditContext {
  readonly existing: CryptoSubscriptionSnapshot | null;
  readonly existingPrice: CryptoPriceTerms | null;
  readonly subscriptions: readonly PlanSubscriptionSnapshot[];
  readonly grants: readonly EntitlementGrantSnapshot[];
  readonly plans: readonly PlanRank[];
}

/** 一次入账要落的全部写（存储在一个 batch 里执行，provider_events 主键冲突 = 重放、整批回滚）。 */
export interface CryptoCreditWrite {
  readonly transfer: CryptoTransfer;
  readonly userId: string;
  readonly orderId: string;
  readonly price: CryptoPrice;
  readonly plan: CryptoCreditPlan;
  /** 新建订阅时的 id（purchase / upgrade）；续期沿用原 id。 */
  readonly subscriptionId: string;
  readonly transactionId: string;
  readonly entitlement: ResolvedEntitlement | null;
  readonly late: boolean;
  readonly now: string;
}

export interface CryptoUnderpaidWrite {
  readonly transfer: CryptoTransfer;
  readonly userId: string;
  readonly orderId: string;
  readonly transactionId: string;
  readonly now: string;
}

/** 写入时 provider_events 主键冲突：同一笔 tx 已被（并发的）另一次处理落过。 */
export class CryptoEventReplayError extends Error {
  constructor(hash: string) {
    super(`crypto event already recorded: ${hash}`);
    this.name = "CryptoEventReplayError";
  }
}

/** 加密预付的存储端口（BILLING_DB）。 */
export interface CryptoPrepayStore {
  findPrice(priceId: string): Promise<CryptoPrice | null>;
  findOrderByOperation(userId: string, operationId: string): Promise<CryptoOrderReceipt | null>;
  findOrder(userId: string, orderId: string): Promise<CryptoOrderReceipt | null>;
  /**
   * 一个 batch：把该用户该网络的 pending 单置 canceled，再插新单。`(user_id, operation_id)` 已有行时两条都不生效，
   * 返回既有行（并发重放也只会有一张单，且不会把首次那张取消掉）。
   */
  placeOrder(
    order: NewCryptoOrder,
  ): Promise<{ readonly receipt: CryptoOrderReceipt; readonly created: boolean }>;
  /** 付款人在该网络的 pending 单与 `since` 之后创建的 expired 单。 */
  listMatchCandidates(
    userId: string,
    network: CryptoNetwork,
    since: string,
  ): Promise<readonly CryptoOrderCandidate[]>;
  hasEvent(hash: string): Promise<boolean>;
  loadCreditContext(userId: string, providerMode: "live" | "sandbox"): Promise<CryptoCreditContext>;
  applyCredit(write: CryptoCreditWrite): Promise<void>;
  applyUnderpaid(write: CryptoUnderpaidWrite): Promise<void>;
  /** 无匹配 / 付款人不是用户：`provider_events(event_type, outcome='ignored')`，已有行则不动。 */
  recordIgnored(transfer: CryptoTransfer, eventType: string, now: string): Promise<void>;
  readCursor(source: string): Promise<string | null>;
  writeCursor(source: string, cursor: string, now: string): Promise<void>;
  /** pending 且已过期 → expired；返回翻转条数。 */
  expirePending(now: string): Promise<number>;
  /** expired / canceled 且过期时刻早于 `before` → 删行；返回删除条数。 */
  purgeClosed(before: string): Promise<number>;
}

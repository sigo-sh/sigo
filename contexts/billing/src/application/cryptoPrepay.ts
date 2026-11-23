import type { IdempotentCommand } from "@sigla/shared-kernel/server";

import type { PlanSubscriptionSnapshot } from "../domain/billing.types";
import { addDays, cryptoExpectedAmount } from "../domain/billingRules";
import {
  CRYPTO_ORDER_RETENTION_DAYS,
  cryptoOrderExpiresAt,
  cryptoProviderMode,
  judgeCryptoPayment,
  planCryptoCredit,
  type CryptoCreditPlan,
  type CryptoNetwork,
  type CryptoTransfer,
} from "../domain/cryptoPrepay";
import {
  CryptoEventReplayError,
  type CryptoOrderReceipt,
  type CryptoPrepayStore,
} from "../domain/cryptoPrepayStore";
import { resolveEntitlement } from "../domain/entitlement";

// 加密预付通道用例（ADR-0236 决策 4′ / 10 / 20–24，SIGLA-1932）。apps/server 装配：下单接口 + `*/5` cron（账本入账、过期、清理）。

export interface CryptoPrepayConfig {
  readonly network: CryptoNetwork;
  /** 收款地址（小写 hex）。 */
  readonly payTo: string;
}

export interface CryptoPrepayDeps {
  readonly store: CryptoPrepayStore;
  readonly now: () => string;
  readonly newId: () => string;
}

export class CryptoOrderError extends Error {
  readonly code: "PRICE_NOT_FOUND" | "PRICE_NOT_AVAILABLE";
  constructor(code: "PRICE_NOT_FOUND" | "PRICE_NOT_AVAILABLE") {
    super(code);
    this.name = "CryptoOrderError";
    this.code = code;
  }
}

export type PlaceCryptoOrderCommand = {
  readonly userId: string;
  /** 付款人 = 会话的 master 地址（`users.wallet_address`）。 */
  readonly walletAddress: string;
  readonly priceId: string;
} & IdempotentCommand;

/**
 * 下单（约定 9 幂等）：同一 `(userId, operationId)` 重放返回首次订单行、不再执行（`created: false`）；否则把该用户该网络的旧 pending
 * 单置 canceled 后建新单，应付额 = 标价。价格须是本网络对应 provider_mode 的在售加密价格。
 */
export async function placeCryptoOrder(
  deps: CryptoPrepayDeps,
  config: CryptoPrepayConfig,
  command: PlaceCryptoOrderCommand,
): Promise<{ readonly receipt: CryptoOrderReceipt; readonly created: boolean }> {
  const replay = await deps.store.findOrderByOperation(command.userId, command.operationId);
  if (replay !== null) return { receipt: replay, created: false };
  const price = await deps.store.findPrice(command.priceId);
  if (price === null) throw new CryptoOrderError("PRICE_NOT_FOUND");
  if (!price.active || price.providerMode !== cryptoProviderMode(config.network)) {
    throw new CryptoOrderError("PRICE_NOT_AVAILABLE");
  }
  const createdAt = deps.now();
  return deps.store.placeOrder({
    orderId: deps.newId(),
    userId: command.userId,
    operationId: command.operationId,
    priceId: price.priceId,
    network: config.network,
    asset: "USDC",
    expectedAmount: cryptoExpectedAmount(price.amount),
    payFromAddress: command.walletAddress.toLowerCase(),
    payToAddress: config.payTo,
    createdAt,
    expiresAt: cryptoOrderExpiresAt(createdAt),
  });
}

export type CryptoSettlementOutcome =
  "credited" | "underpaid" | "unmatched" | "unknown_payer" | "replayed";

export interface SettleCryptoTransferDeps extends CryptoPrepayDeps {
  /** 付款人地址 → user_id（USER_DB `users.wallet_address`，跨库只引 user_id）；不是用户 → null。 */
  readonly userIdForWallet: (address: string) => Promise<string | null>;
}

/**
 * 处理一笔转进收款地址的 USDC（决策 4′ / 21 / 22）：已处理过 → replayed；付款人不是用户 / 无单可命中 → 记 ignored 事件；
 * 少付 → underpaid 终态 + 记实收；否则在一个 batch 内写订单、账本、订阅与权益重算。
 */
export async function settleCryptoTransfer(
  deps: SettleCryptoTransferDeps,
  config: CryptoPrepayConfig,
  transfer: CryptoTransfer,
): Promise<CryptoSettlementOutcome> {
  const { store } = deps;
  if (await store.hasEvent(transfer.hash)) return "replayed";
  const userId = await deps.userIdForWallet(transfer.from);
  if (userId === null) {
    await store.recordIgnored(transfer, "unknown_payer", deps.now());
    return "unknown_payer";
  }
  const candidates = await store.listMatchCandidates(
    userId,
    config.network,
    addDays(transfer.paidAt, -CRYPTO_ORDER_RETENTION_DAYS),
  );
  const verdict = judgeCryptoPayment(candidates, transfer);
  try {
    if (verdict.kind === "unmatched") {
      await store.recordIgnored(transfer, "unmatched", deps.now());
      return "unmatched";
    }
    if (verdict.kind === "underpaid") {
      await store.applyUnderpaid({
        transfer,
        userId,
        orderId: verdict.order.orderId,
        transactionId: deps.newId(),
        now: deps.now(),
      });
      return "underpaid";
    }
    const price = await store.findPrice(verdict.order.priceId);
    if (price === null) throw new Error(`crypto order price missing: ${verdict.order.priceId}`);
    const context = await store.loadCreditContext(userId, price.providerMode);
    const plan = planCryptoCredit({
      price,
      paidAt: transfer.paidAt,
      existing: context.existing,
      existingPrice: context.existingPrice,
    });
    const subscriptionId = plan.kind === "renewal" ? plan.subscriptionId : deps.newId();
    const now = deps.now();
    const entitlement = resolveEntitlement(
      applyPlan(context.subscriptions, plan, subscriptionId, price.planKey, transfer.paidAt),
      context.grants,
      context.plans,
      now,
    );
    await store.applyCredit({
      transfer,
      userId,
      orderId: verdict.order.orderId,
      price,
      plan,
      subscriptionId,
      transactionId: deps.newId(),
      entitlement,
      late: verdict.late,
      now,
    });
    return "credited";
  } catch (error) {
    if (error instanceof CryptoEventReplayError) return "replayed";
    throw error;
  }
}

/** 把入账计划投到订阅快照上，供权益重算（与存储里那批写同一语义）。 */
function applyPlan(
  subscriptions: readonly PlanSubscriptionSnapshot[],
  plan: CryptoCreditPlan,
  subscriptionId: string,
  planKey: string,
  paidAt: string,
): PlanSubscriptionSnapshot[] {
  const fresh: PlanSubscriptionSnapshot = {
    subscriptionId,
    planKey,
    status: "active",
    accessUntil: plan.periodEnd,
    endedAt: null,
  };
  switch (plan.kind) {
    case "purchase":
      return [
        ...subscriptions.map((s) =>
          s.subscriptionId === plan.expireExisting ? { ...s, status: "expired" as const } : s,
        ),
        fresh,
      ];
    case "renewal":
      return subscriptions.map((s) =>
        s.subscriptionId === plan.subscriptionId ? { ...s, accessUntil: plan.periodEnd } : s,
      );
    case "upgrade":
      return [
        ...subscriptions.map((s) =>
          s.subscriptionId === plan.endExisting ? { ...s, endedAt: paidAt } : s,
        ),
        fresh,
      ];
  }
}

export interface SyncCryptoLedgerDeps extends SettleCryptoTransferDeps {
  /** 收款地址账本一页（从 startTime 含起升序）。 */
  readonly ledgerPage: (startTimeMs: number) => Promise<{
    readonly transfers: readonly CryptoTransfer[];
    readonly rowCount: number;
    readonly lastTimeMs: number | null;
  }>;
  readonly pageLimit: number;
}

/** 首次运行（没有断点）往回看多久：只为接住上线前一刻的转账，不回放收款地址的全部历史。 */
const INITIAL_LOOKBACK_MS = 86_400_000;
/** 每次 cron 至多翻几页：权重 20/页，别把同 IP 的 1200/min 预算吃光（剩下的下个周期接着翻）。 */
const MAX_PAGES_PER_RUN = 10;

export function cryptoLedgerSource(config: CryptoPrepayConfig): string {
  return `hl-ledger:${config.network}:${config.payTo}`;
}

/**
 * 轮询收款地址账本并逐笔入账（决策 24）。断点 = 已处理的末条 `time`（ms），下一页从它起（含，重复由 provider_events 去重）。
 * 某笔处理抛错（D1 / HL 暂时故障）就停在它之前、不推断点，下个周期重试；不会跳过任何一笔。
 */
export async function syncCryptoLedger(
  deps: SyncCryptoLedgerDeps,
  config: CryptoPrepayConfig,
): Promise<Record<CryptoSettlementOutcome, number>> {
  const source = cryptoLedgerSource(config);
  const counts: Record<CryptoSettlementOutcome, number> = {
    credited: 0,
    underpaid: 0,
    unmatched: 0,
    unknown_payer: 0,
    replayed: 0,
  };
  const saved = await deps.store.readCursor(source);
  let cursor = saved === null ? Date.parse(deps.now()) - INITIAL_LOOKBACK_MS : Number(saved);
  for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
    const startTime = cursor;
    const result = await deps.ledgerPage(startTime);
    for (const transfer of result.transfers) {
      counts[await settleCryptoTransfer(deps, config, transfer)] += 1;
    }
    if (result.lastTimeMs === null) break;
    // 整页同一毫秒时 +1 防原地打转（同毫秒超过一页的极端情形会漏，HL 单地址不可能）。
    cursor = result.lastTimeMs > startTime ? result.lastTimeMs : startTime + 1;
    await deps.store.writeCursor(source, String(cursor), deps.now());
    if (result.rowCount < deps.pageLimit) break;
  }
  return counts;
}

/** cron 的另两件事（决策 24）：pending 过期翻 expired；expired / canceled 超 90 天删行。 */
export async function maintainCryptoOrders(
  deps: CryptoPrepayDeps,
): Promise<{ readonly expired: number; readonly purged: number }> {
  const now = deps.now();
  const expired = await deps.store.expirePending(now);
  const purged = await deps.store.purgeClosed(addDays(now, -CRYPTO_ORDER_RETENTION_DAYS));
  return { expired, purged };
}

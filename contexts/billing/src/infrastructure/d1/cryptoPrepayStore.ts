import type {
  EntitlementGrantSnapshot,
  PlanRank,
  PlanSubscriptionSnapshot,
  TransactionKind,
} from "../../domain/billing.types";
import type {
  CryptoNetwork,
  CryptoOrderCandidate,
  CryptoTransfer,
  PriceInterval,
} from "../../domain/cryptoPrepay";
import {
  CryptoEventReplayError,
  type CryptoCreditWrite,
  type CryptoOrderReceipt,
  type CryptoPrepayStore,
  type CryptoPrice,
} from "../../domain/cryptoPrepayStore";
import type { BillingD1, BillingSqlStatement } from "./d1.types";

// {@link CryptoPrepayStore} 的 D1 实现（BILLING_DB，迁移 0001 + 0007）。每笔链上转账的处理 = 一个 db.batch，
// batch 首条插 provider_events：主键冲突 = 并发重放，整批回滚（ADR-0236「任一事件先写 provider_events」）。

type OrderRow = {
  order_id: string;
  user_id: string;
  price_id: string;
  network: CryptoNetwork;
  asset: "USDC";
  expected_amount: string;
  pay_to_address: string;
  status: string;
  created_at: string;
  expires_at: string;
};

const ORDER_COLUMNS =
  "order_id, user_id, price_id, network, asset, expected_amount, pay_to_address, status, created_at, expires_at";

type PriceRow = {
  price_id: string;
  plan_key: string;
  interval: PriceInterval;
  interval_count: number;
  amount: string;
  active: number;
  provider_mode: "live" | "sandbox";
};

function toReceipt(row: OrderRow): CryptoOrderReceipt {
  return {
    orderId: row.order_id,
    userId: row.user_id,
    priceId: row.price_id,
    network: row.network,
    asset: row.asset,
    expectedAmount: row.expected_amount,
    payToAddress: row.pay_to_address,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function toPrice(row: PriceRow): CryptoPrice {
  return {
    priceId: row.price_id,
    planKey: row.plan_key,
    interval: row.interval,
    intervalCount: row.interval_count,
    amount: row.amount,
    active: row.active === 1,
    providerMode: row.provider_mode,
  };
}

function isPrimaryKeyConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed: provider_events\./.test(message);
}

function eventPayload(transfer: CryptoTransfer, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...transfer, ...extra });
}

export function createD1CryptoPrepayStore(db: BillingD1): CryptoPrepayStore {
  const orderBy = async (sql: string, ...values: unknown[]) => {
    const row = await db
      .prepare(`SELECT ${ORDER_COLUMNS} FROM crypto_orders WHERE ${sql}`)
      .bind(...values)
      .first<OrderRow>();
    return row ? toReceipt(row) : null;
  };

  const findPrice = async (priceId: string) => {
    const row = await db
      .prepare(
        "SELECT price_id, plan_key, interval, interval_count, amount, active, provider_mode FROM prices WHERE price_id = ? AND channel = 'crypto'",
      )
      .bind(priceId)
      .first<PriceRow>();
    return row ? toPrice(row) : null;
  };

  const runBatch = async (hash: string, statements: BillingSqlStatement[]) => {
    try {
      await db.batch(statements);
    } catch (error) {
      if (isPrimaryKeyConflict(error)) throw new CryptoEventReplayError(hash);
      throw error;
    }
  };

  const insertEvent = (
    transfer: CryptoTransfer,
    eventType: string,
    outcome: "applied" | "ignored",
    now: string,
    subscriptionId: string | null,
    extra: Record<string, unknown> = {},
  ) =>
    db
      .prepare(
        `INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at, processed_at, outcome, subscription_id)
         VALUES ('crypto', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        transfer.hash,
        eventType,
        eventPayload(transfer, extra),
        now,
        now,
        outcome,
        subscriptionId,
      );

  const insertTransaction = (input: {
    transactionId: string;
    userId: string;
    subscriptionId: string | null;
    transfer: CryptoTransfer;
    kind: TransactionKind;
    periodStart: string | null;
    periodEnd: string | null;
    now: string;
  }) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, user_id, subscription_id, channel, provider_txn_ref, kind, amount, currency, period_start, period_end, occurred_at, recorded_at)
         VALUES (?, ?, ?, 'crypto', ?, ?, ?, 'USDC', ?, ?, ?, ?)`,
      )
      .bind(
        input.transactionId,
        input.userId,
        input.subscriptionId,
        input.transfer.hash,
        input.kind,
        input.transfer.amount,
        input.periodStart,
        input.periodEnd,
        input.transfer.paidAt,
        input.now,
      );

  return {
    findPrice,

    findOrderByOperation: (userId, operationId) =>
      orderBy("user_id = ? AND operation_id = ?", userId, operationId),

    findOrder: (userId, orderId) => orderBy("user_id = ? AND order_id = ?", userId, orderId),

    async placeOrder(order) {
      const results = await db.batch([
        // 已有同一幂等键的行时不取消任何单：并发重放不能把首次那张 pending 取消掉。
        db
          .prepare(
            `UPDATE crypto_orders SET status = 'canceled'
             WHERE user_id = ? AND network = ? AND status = 'pending'
               AND NOT EXISTS (SELECT 1 FROM crypto_orders WHERE user_id = ? AND operation_id = ?)`,
          )
          .bind(order.userId, order.network, order.userId, order.operationId),
        db
          .prepare(
            `INSERT INTO crypto_orders (order_id, user_id, operation_id, price_id, network, asset, pay_from_address, pay_to_address, expected_amount, status, created_at, expires_at)
             VALUES (?, ?, ?, ?, ?, 'USDC', ?, ?, ?, 'pending', ?, ?)
             ON CONFLICT (user_id, operation_id) DO NOTHING`,
          )
          .bind(
            order.orderId,
            order.userId,
            order.operationId,
            order.priceId,
            order.network,
            order.payFromAddress,
            order.payToAddress,
            order.expectedAmount,
            order.createdAt,
            order.expiresAt,
          ),
      ]);
      const inserted = (results[1] as { meta?: { changes?: number } } | undefined)?.meta?.changes;
      const receipt = await orderBy(
        "user_id = ? AND operation_id = ?",
        order.userId,
        order.operationId,
      );
      if (receipt === null) throw new Error("crypto_orders: insert left no row");
      return { receipt, created: inserted === 1 && receipt.orderId === order.orderId };
    },

    async listMatchCandidates(userId, network, since) {
      const { results } = await db
        .prepare(
          `SELECT order_id, price_id, status, expected_amount, created_at, expires_at FROM crypto_orders
           WHERE user_id = ? AND network = ?
             AND (status = 'pending' OR (status = 'expired' AND created_at >= ?))`,
        )
        .bind(userId, network, since)
        .all<{
          order_id: string;
          price_id: string;
          status: "pending" | "expired";
          expected_amount: string;
          created_at: string;
          expires_at: string;
        }>();
      return results.map((row): CryptoOrderCandidate => ({
        orderId: row.order_id,
        priceId: row.price_id,
        status: row.status,
        expectedAmount: row.expected_amount,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      }));
    },

    async hasEvent(hash) {
      const row = await db
        .prepare("SELECT 1 AS hit FROM provider_events WHERE channel = 'crypto' AND event_id = ?")
        .bind(hash)
        .first<{ hit: number }>();
      return row !== null;
    },

    async loadCreditContext(userId, providerMode) {
      const [subscriptions, grants, plans] = await Promise.all([
        db
          .prepare(
            `SELECT subscription_id, plan_key, price_id, channel, provider_mode, status, current_period_start, current_period_end, access_until, ended_at
             FROM plan_subscriptions WHERE user_id = ?`,
          )
          .bind(userId)
          .all<{
            subscription_id: string;
            plan_key: string;
            price_id: string;
            channel: string;
            provider_mode: string;
            status: PlanSubscriptionSnapshot["status"];
            current_period_start: string;
            current_period_end: string;
            access_until: string;
            ended_at: string | null;
          }>(),
        db
          .prepare(
            "SELECT grant_id, plan_key, starts_at, ends_at, revoked_at FROM entitlement_grants WHERE user_id = ?",
          )
          .bind(userId)
          .all<{
            grant_id: string;
            plan_key: string;
            starts_at: string;
            ends_at: string | null;
            revoked_at: string | null;
          }>(),
        db.prepare("SELECT plan_key, rank FROM plans").all<{ plan_key: string; rank: number }>(),
      ]);
      // 占名额的加密订阅：与部分唯一索引 plan_subscriptions_one_crypto 同一谓词。
      const holder = subscriptions.results.find(
        (row) =>
          row.channel === "crypto" &&
          row.provider_mode === providerMode &&
          row.status !== "expired" &&
          row.status !== "revoked" &&
          row.ended_at === null,
      );
      return {
        existing: holder
          ? {
              subscriptionId: holder.subscription_id,
              planKey: holder.plan_key,
              priceId: holder.price_id,
              currentPeriodStart: holder.current_period_start,
              currentPeriodEnd: holder.current_period_end,
              accessUntil: holder.access_until,
            }
          : null,
        existingPrice: holder ? await findPrice(holder.price_id) : null,
        subscriptions: subscriptions.results.map((row): PlanSubscriptionSnapshot => ({
          subscriptionId: row.subscription_id,
          planKey: row.plan_key,
          status: row.status,
          accessUntil: row.access_until,
          endedAt: row.ended_at,
        })),
        grants: grants.results.map((row): EntitlementGrantSnapshot => ({
          grantId: row.grant_id,
          planKey: row.plan_key,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          revokedAt: row.revoked_at,
        })),
        plans: plans.results.map((row): PlanRank => ({ planKey: row.plan_key, rank: row.rank })),
      };
    },

    async applyCredit(write: CryptoCreditWrite) {
      const { transfer, plan, price, now, userId, subscriptionId } = write;
      const paidAt = transfer.paidAt;
      const statements: BillingSqlStatement[] = [
        insertEvent(
          transfer,
          write.late ? "transfer.credited_late" : "transfer.credited",
          "applied",
          now,
          subscriptionId,
          { orderId: write.orderId, kind: plan.kind },
        ),
      ];
      const insertSubscription = () =>
        db
          .prepare(
            `INSERT INTO plan_subscriptions (subscription_id, user_id, plan_key, price_id, channel, provider_ref, provider_mode, status, auto_renew, current_period_start, current_period_end, access_until, source_updated_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'crypto', NULL, ?, 'active', 0, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            subscriptionId,
            userId,
            price.planKey,
            price.priceId,
            price.providerMode,
            plan.periodStart,
            plan.periodEnd,
            plan.periodEnd,
            paidAt,
            now,
            now,
          );
      switch (plan.kind) {
        case "purchase":
          if (plan.expireExisting !== null) {
            statements.push(
              db
                .prepare(
                  "UPDATE plan_subscriptions SET status = 'expired', source_updated_at = ?, updated_at = ? WHERE subscription_id = ?",
                )
                .bind(paidAt, now, plan.expireExisting),
            );
          }
          statements.push(insertSubscription());
          break;
        case "renewal":
          statements.push(
            db
              .prepare(
                `UPDATE plan_subscriptions
                 SET price_id = ?, current_period_start = ?, current_period_end = ?, access_until = ?, source_updated_at = ?, updated_at = ?
                 WHERE subscription_id = ?`,
              )
              .bind(
                price.priceId,
                plan.periodStart,
                plan.periodEnd,
                plan.periodEnd,
                paidAt,
                now,
                plan.subscriptionId,
              ),
          );
          break;
        case "upgrade":
          statements.push(
            db
              .prepare(
                "UPDATE plan_subscriptions SET ended_at = ?, source_updated_at = ?, updated_at = ? WHERE subscription_id = ?",
              )
              .bind(paidAt, paidAt, now, plan.endExisting),
            insertSubscription(),
          );
          break;
      }
      statements.push(
        insertTransaction({
          transactionId: write.transactionId,
          userId,
          subscriptionId,
          transfer,
          kind: plan.kind,
          periodStart: plan.periodStart,
          periodEnd: plan.periodEnd,
          now,
        }),
        db
          .prepare(
            `UPDATE crypto_orders
             SET status = 'credited', paid_tx_hash = ?, paid_amount = ?, paid_at = ?, credited_subscription_id = ?, credited_at = ?
             WHERE order_id = ? AND status IN ('pending','expired')`,
          )
          .bind(transfer.hash, transfer.amount, paidAt, subscriptionId, now, write.orderId),
        write.entitlement === null
          ? db.prepare("DELETE FROM entitlements WHERE user_id = ?").bind(userId)
          : db
              .prepare(
                `INSERT INTO entitlements (user_id, plan_key, source, source_id, access_until, version, computed_at)
                 VALUES (?, ?, ?, ?, ?, 1, ?)
                 ON CONFLICT (user_id) DO UPDATE SET
                   plan_key = excluded.plan_key, source = excluded.source, source_id = excluded.source_id,
                   access_until = excluded.access_until, version = entitlements.version + 1, computed_at = excluded.computed_at`,
              )
              .bind(
                userId,
                write.entitlement.planKey,
                write.entitlement.source,
                write.entitlement.sourceId,
                write.entitlement.accessUntil,
                now,
              ),
      );
      await runBatch(transfer.hash, statements);
    },

    async applyUnderpaid(write) {
      const { transfer, now } = write;
      await runBatch(transfer.hash, [
        insertEvent(transfer, "transfer.underpaid", "applied", now, null, {
          orderId: write.orderId,
        }),
        insertTransaction({
          transactionId: write.transactionId,
          userId: write.userId,
          subscriptionId: null,
          transfer,
          kind: "purchase",
          periodStart: null,
          periodEnd: null,
          now,
        }),
        db
          .prepare(
            `UPDATE crypto_orders SET status = 'underpaid', paid_tx_hash = ?, paid_amount = ?, paid_at = ?
             WHERE order_id = ? AND status IN ('pending','expired')`,
          )
          .bind(transfer.hash, transfer.amount, transfer.paidAt, write.orderId),
      ]);
    },

    async recordIgnored(transfer, eventType, now) {
      await db
        .prepare(
          `INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at, processed_at, outcome)
           VALUES ('crypto', ?, ?, ?, ?, ?, 'ignored')
           ON CONFLICT (channel, event_id) DO NOTHING`,
        )
        .bind(transfer.hash, eventType, eventPayload(transfer), now, now)
        .run();
    },

    async readCursor(source) {
      const row = await db
        .prepare("SELECT cursor FROM provider_sync_cursors WHERE source = ?")
        .bind(source)
        .first<{ cursor: string }>();
      return row?.cursor ?? null;
    },

    async writeCursor(source, cursor, now) {
      await db
        .prepare(
          `INSERT INTO provider_sync_cursors (source, cursor, updated_at) VALUES (?, ?, ?)
           ON CONFLICT (source) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
        )
        .bind(source, cursor, now)
        .run();
    },

    async expirePending(now) {
      const result = await db
        .prepare(
          "UPDATE crypto_orders SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?",
        )
        .bind(now)
        .run();
      return result.meta.changes;
    },

    async purgeClosed(before) {
      const result = await db
        .prepare(
          "DELETE FROM crypto_orders WHERE status IN ('expired','canceled') AND expires_at < ?",
        )
        .bind(before)
        .run();
      return result.meta.changes;
    },
  };
}

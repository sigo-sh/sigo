// 收款通道状态 → 付费订阅状态 / 动作的映射（ADR-0236「通道状态映射」表）。处理器拿到映射结果后在一个 db.batch 里落库；
// 本模块只做纯映射，不碰 IO。

import type { PlanSubscriptionStatus, TransactionKind } from "./billing.types";

export interface StripeStatusProjection {
  readonly status: PlanSubscriptionStatus;
  readonly autoRenew: boolean;
}

const STRIPE_STATUS: Readonly<Record<string, PlanSubscriptionStatus>> = {
  active: "active",
  past_due: "past_due",
  unpaid: "past_due",
  canceled: "expired",
  incomplete_expired: "expired",
  paused: "expired",
};

/**
 * Stripe `customer.subscription.*` 的 `status` + `cancel_at_period_end` → 付费订阅状态。
 * `incomplete`（首笔未付）、`trialing`（不做试用，决策 7）与未知状态返回 null：不建订阅，事件记 ignored。
 * 值域见 https://docs.stripe.com/api/subscriptions/object#subscription_object-status 。
 */
export function mapStripeStatus(
  stripeStatus: string,
  cancelAtPeriodEnd: boolean,
): StripeStatusProjection | null {
  const status = Object.hasOwn(STRIPE_STATUS, stripeStatus)
    ? STRIPE_STATUS[stripeStatus]
    : undefined;
  return status === undefined ? null : { status, autoRenew: !cancelAtPeriodEnd };
}

/** Apple 通知映射出的动作；`ledger` 是同 batch 要写的 `transactions.kind`。 */
export type AppleSubscriptionAction =
  | {
      readonly kind: "upsert";
      readonly status: "active";
      readonly ledger: Extract<TransactionKind, "purchase" | "renewal" | "upgrade">;
    }
  | { readonly kind: "setAutoRenew"; readonly autoRenew: boolean }
  | { readonly kind: "setStatus"; readonly status: PlanSubscriptionStatus }
  | { readonly kind: "revoke"; readonly ledger: Extract<TransactionKind, "refund"> }
  /** 改 `plan_key` / `price_id`（下个续期生效的档位）。 */
  | { readonly kind: "changePlan" }
  /** 只记 `provider_events`，不动订阅。 */
  | { readonly kind: "ignore" };

/**
 * App Store Server Notifications V2 的 `notificationType` + `subtype` → 付费订阅动作。
 * 订阅键 = `originalTransactionId`，入账键 = `transactionId`（由处理器取，这里不管）。
 * 值域见 https://developer.apple.com/documentation/appstoreservernotifications/notificationtype 。
 *
 * DID_FAIL_TO_RENEW 不带 GRACE_PERIOD 时 Apple 仍在重试扣款但已不给访问：记 past_due，访问截止不延长。
 */
export function mapAppleNotification(
  notificationType: string,
  subtype: string | undefined,
): AppleSubscriptionAction {
  switch (notificationType) {
    case "SUBSCRIBED":
      return { kind: "upsert", status: "active", ledger: "purchase" };
    case "DID_RENEW":
      return { kind: "upsert", status: "active", ledger: "renewal" };
    case "OFFER_REDEEMED":
      return {
        kind: "upsert",
        status: "active",
        ledger: subtype === "UPGRADE" ? "upgrade" : "purchase",
      };
    case "DID_CHANGE_RENEWAL_STATUS":
      return { kind: "setAutoRenew", autoRenew: subtype !== "AUTO_RENEW_DISABLED" };
    case "DID_FAIL_TO_RENEW":
      return { kind: "setStatus", status: subtype === "GRACE_PERIOD" ? "grace" : "past_due" };
    case "EXPIRED":
    case "GRACE_PERIOD_EXPIRED":
      return { kind: "setStatus", status: "expired" };
    case "REFUND":
    case "REVOKE":
      return { kind: "revoke", ledger: "refund" };
    case "DID_CHANGE_RENEWAL_PREF":
      return { kind: "changePlan" };
    default:
      return { kind: "ignore" };
  }
}

// 起步额度发放（ADR-0239 §7 / 待裁决 2，SIGLA-1943 裁决）：BILLING_DB `allowance_grants` 的一行 = 一笔平台额度发放。
// 这里只管「发不发、发多少、何时到期」；消耗（额度桶、FEFO）在所有者 DO（ADR-0239 §6「消耗权威 = 所有者 DO」）。
// 金额 TEXT 十进制进出、全程 BigNumber（铁律 3）；时间是服务端生成的 ISO 串。

import { safeBNNullable } from "@sigla/shared-kernel/server";

import { addDays } from "./billingRules";

/** 发放种类（会增长的值域：运营活动另发新 kind，表结构不变）。每个 `(user_id, kind)` 终身一次。 */
export const ALLOWANCE_GRANT_KINDS = ["starter", "starter_deposit_bonus"] as const;
export type AllowanceGrantKind = (typeof ALLOWANCE_GRANT_KINDS)[number];

/** 起步额度缺省金额（USD，SIGLA-1942 大佬 2026-11-04 拍板）；bot KV `hosted.starterAllowanceMicroUsd` 可覆盖。 */
export const STARTER_ALLOWANCE_USD = "0.5";
/** 起步额度有效期：发放起 7 天。 */
export const STARTER_ALLOWANCE_DAYS = 7;
/**
 * 金额硬上限：每个刷号地址的成本约 $1（HL 新地址首笔转入激活费 1 USDC，SIGLA-1943 spike §3），入金加赠 = 基础起步额度，
 * 超过 $1 刷号就有赚。覆盖值超出上限（或非法）一律回落缺省值，不让一次 KV 手误把账本写穿。
 */
export const STARTER_ALLOWANCE_MAX_USD = "1";

/** `allowance_grants` 一行。 */
export interface AllowanceGrant {
  readonly grantId: string;
  readonly userId: string;
  readonly kind: AllowanceGrantKind;
  readonly amountUsd: string;
  readonly currency: "USD";
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly createdAt: string;
}

/**
 * 起步额度的金额：覆盖值（KV）是 (0, 上限] 内的十进制串才用，否则用缺省值。返回规范化的十进制串（`"0.50"` → `"0.5"`）。
 */
export function starterAllowanceAmount(overrideUsd: string | null | undefined): string {
  const override = safeBNNullable(overrideUsd);
  if (override === null || !override.isFinite() || !override.gt(0)) return STARTER_ALLOWANCE_USD;
  if (override.gt(STARTER_ALLOWANCE_MAX_USD)) return STARTER_ALLOWANCE_USD;
  return override.toFixed();
}

/** 新发一笔起步额度：发放起 {@link STARTER_ALLOWANCE_DAYS} 天到期。 */
export function newStarterGrant(input: {
  readonly grantId: string;
  readonly userId: string;
  readonly amountUsd: string;
  readonly now: string;
}): AllowanceGrant {
  return {
    grantId: input.grantId,
    userId: input.userId,
    kind: "starter",
    amountUsd: input.amountUsd,
    currency: "USD",
    startsAt: input.now,
    expiresAt: addDays(input.now, STARTER_ALLOWANCE_DAYS),
    createdAt: input.now,
  };
}

/**
 * 入金加赠：金额 = 同一用户的基础起步额度、到期 = 它的到期（SIGLA-1943 裁决）。起步额度窗口已过（`now ≥ expiresAt`）→ null，
 * 不再发。是否「有过入金」由调用方先判（{@link hasHlDeposit}）。
 */
export function newStarterDepositBonusGrant(
  starter: AllowanceGrant,
  input: { readonly grantId: string; readonly now: string },
): AllowanceGrant | null {
  if (Date.parse(input.now) >= Date.parse(starter.expiresAt)) return null;
  return {
    grantId: input.grantId,
    userId: starter.userId,
    kind: "starter_deposit_bonus",
    amountUsd: starter.amountUsd,
    currency: "USD",
    startsAt: input.now,
    expiresAt: starter.expiresAt,
    createdAt: input.now,
  };
}

/**
 * HL `userNonFundingLedgerUpdates` 一行里判据要用的部分（infrastructure 解码后交给 domain）。地址已小写。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals
 */
export interface LedgerTransfer {
  readonly type: string;
  readonly user: string | null;
  readonly destination: string | null;
}

/** 可能是「别人转给我」的 delta 类型（spike §1）；其余类型（含未知新类型）一律不算，fail-closed。 */
const INBOUND_TRANSFER_TYPES: ReadonlySet<string> = new Set([
  "send",
  "spotTransfer",
  "internalTransfer",
]);

/**
 * 「有过入金」判据（SIGLA-1943 spike `docs/spikes/starter-allowance-deposit-signal/FINDINGS.md` §4）：账本首页（升序、
 * ≤ 2000 条，最早的就是第一笔资金进来）里至少一行是
 * - `deposit`（Arbitrum 桥）；或
 * - `send` / `spotTransfer` / `internalTransfer` 且 `destination === master` 且 `user !== master`（CCTP / HyperEVM 的
 *   CoreDepositWallet `send`、system address `spotTransfer`、CEX / 他人转入、Unit）。
 * 自己转出、`accountClassTransfer` / `vaultDeposit` 等账户内挪动不算。结果单调：有过就永远有过。
 */
export function hasHlDeposit(master: string, ledger: readonly LedgerTransfer[]): boolean {
  const me = master.toLowerCase();
  return ledger.some(
    (row) =>
      row.type === "deposit" ||
      (INBOUND_TRANSFER_TYPES.has(row.type) && row.destination === me && row.user !== me),
  );
}

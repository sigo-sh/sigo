import type { AllowanceBucketKind } from "../value-objects/enums";

/**
 * 额度桶（Allowance Bucket，ADR-0239 §4）：平台额度的一份。金额 / 已用都是 USD 十进制串（BigNumber 运算，铁律 3）；
 * `usedUsd` 允许超过 `amountUsd`（末次调用透支，≤ 一次调用的花费）。生效区间左闭右开 `[startsAt, expiresAt)`。
 */
export interface AllowanceBucket {
  readonly bucketId: string;
  readonly kind: AllowanceBucketKind;
  readonly amountUsd: string;
  readonly usedUsd: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  /** 来源引用：每日额度 = UTC 日；起步额度 = BILLING_DB 的发放记录 id。 */
  readonly sourceRef: string | null;
}

/** 起步额度的两种发放（BILLING_DB `allowance_grants.kind`，SIGLA-1943 裁决）：基础起步额度 + 7 天窗口内入金的加赠。 */
export type StarterGrantKind = "starter" | "starter_deposit_bonus";

/**
 * 领取回执（server `SessionRpc` 回给 DO，ADR-0239 §7）。`created` = 这笔就是发给这次请求（幂等键 = 发放 id）的；false = 这个
 * `user_id` 早由别的请求领过（硬删前的旧 DO），回的是原记录。
 * 金额是 USD 十进制串；到期时刻不随重领改变。
 */
export interface StarterGrantReceipt {
  readonly grantId: string;
  readonly kind: StarterGrantKind;
  readonly amountUsd: string;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly created: boolean;
}

/**
 * 本 DO 的领取状态（`allowance_claims` 一行）：`requestId` 是本 DO 生成的幂等键（= 期望的发放 id）；领到了带回执的 id 与到期，
 * 没领到带下一次可重试的时刻。
 */
export type StarterGrantClaim =
  | {
      readonly kind: StarterGrantKind;
      readonly requestId: string;
      readonly grantId: string;
      readonly expiresAt: string;
      readonly nextAttemptAt: null;
    }
  | {
      readonly kind: StarterGrantKind;
      readonly requestId: string;
      readonly grantId: null;
      readonly expiresAt: null;
      readonly nextAttemptAt: string;
    };

/** 某个 UTC 日的每日额度已用比例（托管用量页的柱，SIGLA-1948）。 */
export interface DailyUsageRatio {
  /** UTC `YYYY-MM-DD`。 */
  readonly day: string;
  /** 当日每日额度桶的已用比例，十进制串、夹在 [0, 1]。 */
  readonly usedRatio: string;
}

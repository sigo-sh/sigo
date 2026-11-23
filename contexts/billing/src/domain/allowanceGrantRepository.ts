import type { AllowanceGrant, AllowanceGrantKind } from "./allowanceGrant";

/** 一次领取的结果：`created` = 这笔就是按本次请求的发放 id 建的；false = 该 `(user_id, kind)` 早由别的请求领过，`grant` 是原记录。 */
export interface GrantClaim {
  readonly grant: AllowanceGrant;
  readonly created: boolean;
}

/** BILLING_DB `allowance_grants` 的端口（ADR-0239 §7）。账本永久保留：只插不改不删。 */
export interface AllowanceGrantRepository {
  find(userId: string, kind: AllowanceGrantKind): Promise<AllowanceGrant | null>;
  /** `(user_id, kind)` 部分唯一索引兜住终身一次：冲突不写、回原记录（并发两次领取也只落一行）。 */
  insertIfAbsent(grant: AllowanceGrant): Promise<GrantClaim>;
}

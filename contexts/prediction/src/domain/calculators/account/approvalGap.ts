/**
 * approvalGap — 「链上授权读数 → 有没有缺口」的**纯判别**。
 *
 * 从 adapter 里抽出来单独成篇，因为这里有两条真判据（不是取数细节）：
 * 1. **任一项未授权即算缺口**——授权集是 AND，缺一项就下不了单；
 * 2. **读失败不算缺口**（保守）——RPC 抖一下就把用户打回「去做 Enable Trading」是**更坏**的谎：
 *    它让一个已经设置好的用户去重跑 setup，而真缺授权的兜底还有 CLOB 拒单。
 *    宁可漏报也不误报，方向是刻意选的。
 *
 * React-free（domain 层铁律）。零 mock 可测。
 */

/** 一项授权的读数。`ok=false` = 这次没读到（RPC 失败），此时 `approved` 无意义。 */
export interface ApprovalRead {
  readonly ok: boolean;
  readonly approved: boolean;
}

/** 有没有授权缺口（`true` = 缺，门应显 Enable Trading）。 */
export function hasApprovalGap(reads: readonly ApprovalRead[]): boolean {
  return reads.some((read) => read.ok && !read.approved);
}

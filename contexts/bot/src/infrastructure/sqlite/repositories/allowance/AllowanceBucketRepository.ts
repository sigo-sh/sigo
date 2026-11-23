import { isoTime } from "@sigla/do-sqlite";

import type { AllowanceBucket } from "../../../../domain/entities/allowance";
import type { AllowanceBucketKind } from "../../../../domain/value-objects/enums";
import type { RepositoryContext } from "../context";

type BucketRow = {
  bucket_id: string;
  kind: AllowanceBucketKind;
  amount_usd: string;
  used_usd: string;
  starts_at: string;
  expires_at: string;
  source_ref: string | null;
};

/**
 * `allowance_buckets`（ADR-0239 §4）：额度桶的存取。扣费规则（FEFO、透支）在 domain `platformAllowance`，这里只按算好的结果
 * 写「已用」。DO 单线程，读 → 算 → 写之间没有 await 即原子。
 */
export class AllowanceBucketRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 此刻还没到期的桶（含尚未生效的）；生效判定归 domain。 */
  listUnexpired(now: Date): AllowanceBucket[] {
    return this.ctx.storage.sql
      .exec<BucketRow>(
        `SELECT bucket_id, kind, amount_usd, used_usd, starts_at, expires_at, source_ref
         FROM bot_allowance_buckets WHERE expires_at > ? ORDER BY expires_at, starts_at, bucket_id`,
        isoTime(now),
      )
      .toArray()
      .map(toBucket);
  }

  /** 惰性建桶：同 id 已在则不动（每日额度当日只建一次，金额定格在建桶那一刻）。 */
  ensure(bucket: AllowanceBucket): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_allowance_buckets (bucket_id, kind, amount_usd, used_usd, starts_at, expires_at, source_ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bucket_id) DO NOTHING`,
      bucket.bucketId,
      bucket.kind,
      bucket.amountUsd,
      bucket.usedUsd,
      bucket.startsAt,
      bucket.expiresAt,
      bucket.sourceRef,
      isoTime(this.ctx.now()),
    );
  }

  /** 改桶金额（日内升级到付费档时调高当日桶，比较归调用方 BigNumber）。 */
  setAmount(bucketId: string, amountUsd: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_allowance_buckets SET amount_usd = ? WHERE bucket_id = ?",
      amountUsd,
      bucketId,
    );
  }

  setUsed(bucketId: string, usedUsd: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_allowance_buckets SET used_usd = ? WHERE bucket_id = ?",
      usedUsd,
      bucketId,
    );
  }

  /** 保留期清理：到期早于此刻的桶（已不参与任何计算）。 */
  deleteExpiredBefore(at: string): void {
    this.ctx.storage.sql.exec("DELETE FROM bot_allowance_buckets WHERE expires_at <= ?", at);
  }
}

function toBucket(row: BucketRow): AllowanceBucket {
  return {
    bucketId: row.bucket_id,
    kind: row.kind,
    amountUsd: row.amount_usd,
    usedUsd: row.used_usd,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    sourceRef: row.source_ref,
  };
}

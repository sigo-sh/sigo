import { sql } from "drizzle-orm";

import type { AccountsDatabase } from "./auth.ts";
import { rateLimits } from "./schema.ts";

// 账号服务之外的端点（代签、「我的电脑」）按客户端 IP 限流，计数与 better-auth 同表（rate_limits），
// key 带 `herdbeat:` 前缀与桶名，和 better-auth 的「IP + 路径」key 不会重叠。

/** 一类端点的限流规则：每个 IP 在 `windowSeconds` 内最多 `max` 次。 */
export interface RateLimitRule {
  bucket: string;
  max: number;
  windowSeconds: number;
}

/**
 * 记一次请求并判断是否仍在限额内。IP 取 Cloudflare 边缘覆盖写入的 cf-connecting-ip（客户端伪造不了）；
 * 没有这个头时（非 Cloudflare 环境）不限流，与 better-auth 的处理一致。
 * 固定窗口：窗口过期后的第一次请求重新计数。一条 upsert 完成，并发请求不会丢计数。
 */
export async function consumeRateLimit(
  db: AccountsDatabase,
  request: Request,
  rule: RateLimitRule,
  now: number = Date.now(),
): Promise<boolean> {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return true;
  const windowStart = now - rule.windowSeconds * 1000;
  const [row] = await db
    .insert(rateLimits)
    .values({
      id: crypto.randomUUID(),
      key: `herdbeat:${rule.bucket}:${ip}`,
      count: 1,
      lastRequest: now,
    })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`CASE WHEN ${rateLimits.lastRequest} <= ${windowStart} THEN 1 ELSE ${rateLimits.count} + 1 END`,
        lastRequest: sql`CASE WHEN ${rateLimits.lastRequest} <= ${windowStart} THEN ${now} ELSE ${rateLimits.lastRequest} END`,
      },
    })
    .returning({ count: rateLimits.count });
  return (row?.count ?? 1) <= rule.max;
}

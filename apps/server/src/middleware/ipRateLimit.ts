/**
 * per-isolate best-effort 滑窗限流（**存量原样搬迁**，实现一行未改）。
 *
 * ⚠️ 本门仍是 per-isolate `Map`（实际配额 ≈ `60 × isolate 数`），只当**未鉴权前的 IP 兜底**。
 * 真限流已迁出：`/api/builder/v1/sign` 在会话门之后另有 `userRateLimit`，用 CF Rate Limiting binding
 * 按调用方 `user:<user_id>` 计（SIGLA-1398 包 C，跨 isolate 一致）。其余路由仍只有本门——要真限流照
 * `userRateLimit` 加 binding，不要在这里补 DO/KV。
 *
 * ⚠️ ~~第二个失效面：zone Cache Rule 命中时 Worker 根本不执行 ⇒ 本门被整个绕过~~ **这条作废**
 * （ADR-0084 D5 订正 6）：zone Cache Rule 圈不住 eyeball 打进来的那一发（Workers 跑在 cache 前面），
 * 自家响应的缓存改由 `middleware/edgeCache.ts` 在 **Worker 内**做 ⇒ **每一发都进 Worker、都过本门**，
 * 缓存命中照样计配额。这是有意的：缓存省的是上游，不是滥用防线。
 */
import type { MiddlewareHandler } from "hono";

import type { ServerEnv } from "../bindings";
import { json } from "../http";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
const hits = new Map<string, number[]>();

/** best-effort 滑窗限流：同一 `clientId` 在窗口内超过配额 → true。`nowMs` 注入（测试传固定值）。 */
export function rateLimited(clientId: string, nowMs: number): boolean {
  const recent = (hits.get(clientId) ?? []).filter((t) => nowMs - t < RATE_LIMIT_WINDOW_MS);
  recent.push(nowMs);
  hits.set(clientId, recent);
  // 顺带清掉窗口外已空的 key，避免 map 随不同 IP 无限增长（per-isolate best-effort，真限流仍需 DO/KV）。
  for (const [id, times] of hits) {
    if (times.length > 0 && nowMs - times[times.length - 1]! >= RATE_LIMIT_WINDOW_MS)
      hits.delete(id);
  }
  return recent.length > RATE_LIMIT_MAX;
}

/** 按 `CF-Connecting-IP` 计数的限流门：超配额 → 429。 */
export const ipRateLimit: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const clientId = c.req.header("CF-Connecting-IP") ?? "unknown";
  if (rateLimited(clientId, c.get("nowMs"))) return json({ error: "rate limited" }, 429);
  await next();
  return;
};

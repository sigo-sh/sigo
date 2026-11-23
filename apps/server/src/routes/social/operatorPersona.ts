/**
 * 运营账号（persona）的现查与 60 秒边缘缓存（ADR-0283 §6，SIGLA-2312）。
 *
 * 群内写操作不把运营身份写进票据 / 群 DO：由 Worker 或扇出分片按 `userId` 现查运营人员目录，
 * 只把 `operatorId` 作为调用方身份传给群 DO。查询结果在边缘缓存 60 秒，停用最迟 60 秒后生效。
 * 缓存不可用（node 测试池 / `*.workers.dev`）时透明降级为直查 D1——语义不变，只是每次都读库。
 */
import { createD1OperatorDirectory, resolvePersonaOperator } from "@sigla/users/server";

import { defaultEdgeCache, type EdgeCachePort } from "../../platform/cacheStorage";

/** 目录适配器实际用到的 D1 端口（不从 ServerEnv 反推）。 */
type UserD1 = Parameters<typeof createD1OperatorDirectory>[0];

/** 运营身份查询结果的缓存窗口（ADR-0283 §6：停用最多 60 秒后生效）。 */
export const PERSONA_CACHE_SECONDS = 60;

interface CachedPersona {
  readonly operatorId: string | null;
  readonly fetchedAtMs: number;
}

/** Cache API 的键（绝对 URL；用户 ID 编码后进 path，避免拼 query 混淆）。 */
export function personaCacheKey(userId: string): string {
  return `https://sigla-persona.internal/operators/${encodeURIComponent(userId)}`;
}

/**
 * 按绑定的运营账号解析出 active 运营人员的 `operatorId`；未绑定 / 已停用 / 无 USER_DB → null。
 * `cache` 显式传入便于单测；生产走 `caches.default`。
 */
export async function resolvePersonaOperatorId(
  db: UserD1 | undefined,
  userId: string,
  nowMs: number,
  cache: EdgeCachePort | undefined = defaultEdgeCache(),
): Promise<string | null> {
  if (db === undefined || userId === "") return null;
  const key = personaCacheKey(userId);
  const hit = await cache?.match(key);
  if (hit !== undefined) {
    try {
      const cached: CachedPersona = await hit.json();
      // 即使 Cache API 自己没按 max-age 过期，也按写入时刻硬判 60 秒，避免停用后长期失明。
      if (
        (cached.operatorId === null || typeof cached.operatorId === "string") &&
        typeof cached.fetchedAtMs === "number" &&
        nowMs - cached.fetchedAtMs < PERSONA_CACHE_SECONDS * 1000
      )
        return cached.operatorId;
    } catch {
      // 坏缓存按未命中处理，重新查目录。
    }
  }
  const operator = await resolvePersonaOperator(createD1OperatorDirectory(db), userId);
  const operatorId = operator?.operatorId ?? null;
  const body: CachedPersona = { operatorId, fetchedAtMs: nowMs };
  await cache
    ?.put(
      key,
      new Response(JSON.stringify(body), {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${String(PERSONA_CACHE_SECONDS)}`,
        },
      }),
    )
    .catch(() => undefined);
  return operatorId;
}

/** 测试用：清掉某个运营账号的缓存（生产不需要，等 60 秒自然过期）。 */
export async function clearPersonaCache(userId: string): Promise<void> {
  const storage = (
    globalThis as {
      caches?: { default?: { delete(key: string): Promise<boolean> } };
    }
  ).caches;
  await storage?.default?.delete(personaCacheKey(userId));
}

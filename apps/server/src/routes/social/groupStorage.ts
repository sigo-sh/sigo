/**
 * 群图片 / 图标 / 冷历史的平台 adapter（SIG-42，从 groupRoutes 搬来）：私有 R2 桶、边缘缓存、CSAM 扫描，
 * 装成 `@sigla/social/server` 群管理 / 群内容服务的存储端口。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  decodeGroupArchiveSegment,
  signGroupMediaUrl,
  type GroupArchivedMessage,
  type GroupArchiveReader,
  type GroupHistoryBody,
  type GroupImageScan,
  type GroupObjectStore,
  type GroupSnapshotCache,
} from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import { defaultEdgeCache } from "../../platform/cacheStorage";
import { csamGate } from "../../platform/csamScan";

/** 群图片与图标同一个私有桶；未绑定 = 503。 */
export function groupBucket(c: Context<ServerEnv>): R2Bucket {
  const bucket = c.env.SOCIAL_GROUP_BUCKET;
  if (!bucket) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return bucket;
}

/** 桶按调用现取：未绑定时 `put` 抛错，用例回 SERVICE_UNAVAILABLE。 */
export function groupObjectStore(c: Context<ServerEnv>): GroupObjectStore {
  return {
    async put(objectKey, bytes, mime, cacheControl) {
      await groupBucket(c).put(objectKey, bytes, {
        httpMetadata: { contentType: mime, cacheControl },
      });
    },
    async delete(objectKey) {
      await groupBucket(c).delete(objectKey);
    },
  };
}

/** CSAM 扫描（生产 fail closed）：命中记结构化日志由 `csamGate` 负责。 */
export function groupImageScan(c: Context<ServerEnv>): GroupImageScan {
  return async (bytes, mime, context) => {
    const csam = await csamGate(c.env, bytes, mime, { event: "group_csam_match", ...context });
    return csam.ok ? { ok: true } : { ok: false, error: csam.error };
  };
}

/**
 * 归档段在边缘缓存里的保留时长：段 key 带版本、内容不可变，但抹除重写后旧版本里还有被抹的原文——
 * 缓存不长于旧对象的删除宽限期（10 分钟），被抹的正文在边缘的尾巴与 R2 一样短。
 */
const ARCHIVE_SEGMENT_CACHE_CONTROL = "public, max-age=600";

/** 冷历史读端口：边缘缓存（按段 key）→ 私有 R2；签名与群 DO 同一把密钥（缺失 = 不签，客户端走会话读）。 */
export function groupArchiveReader(c: Context<ServerEnv>): GroupArchiveReader {
  const bucket = groupBucket(c);
  const cache = defaultEdgeCache();
  const secret = c.env.SOCIAL_GROUP_TICKET_SECRET;
  return {
    nowMs: c.get("nowMs"),
    async readSegment(key): Promise<readonly GroupArchivedMessage[] | null> {
      const cacheKey = new URL(`/__group-archive/${key}`, c.req.url).toString();
      const hit = await cache?.match(cacheKey);
      if (hit !== undefined)
        return decodeGroupArchiveSegment(new Uint8Array(await hit.arrayBuffer()));
      const object = await bucket.get(key);
      if (object === null) return null;
      const bytes = new Uint8Array(await object.arrayBuffer());
      await cache
        ?.put(
          cacheKey,
          new Response(bytes, { headers: { "Cache-Control": ARCHIVE_SEGMENT_CACHE_CONTROL } }),
        )
        .catch(() => undefined);
      return decodeGroupArchiveSegment(bytes);
    },
    signMedia: async (claims) => (secret ? signGroupMediaUrl(secret, claims) : null),
  };
}

/** 访客最新一页的边缘快照缓存；本地 / 测试宿主没有 Cache API = null。 */
export function groupSnapshotCache(): GroupSnapshotCache | null {
  const cache = defaultEdgeCache();
  if (cache === undefined) return null;
  return {
    async get(key) {
      const hit = await cache.match(key);
      return hit === undefined ? null : await hit.json<GroupHistoryBody>();
    },
    async put(key, body, maxAgeSeconds) {
      await cache.put(
        key,
        new Response(JSON.stringify(body), {
          headers: { "cache-control": `public, max-age=${maxAgeSeconds}` },
        }),
      );
    },
  };
}

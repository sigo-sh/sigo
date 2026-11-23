import type { ChunkBucket } from "@sigla/strategy/server";

// R2 桶 → JSON 对象存储端口。行情归档（SIGLA-1871）：格式、只追加与修订号规则在 `@sigla/strategy/server`，只有 production
// 的采集 DO 调 `put`、回测（两 env）只 `get`。回测大块结果（SIGLA-1875）也走这个适配，桶按环境各一个。

export function r2ChunkBucket(bucket: R2Bucket): ChunkBucket {
  return {
    async get(key) {
      const object = await bucket.get(key);
      return object === null ? null : object.json<unknown>();
    },
    async firstKey(prefix) {
      const { objects } = await bucket.list({ prefix, limit: 1 });
      return objects[0]?.key ?? null;
    },
    async put(key, value) {
      await bucket.put(key, JSON.stringify(value), {
        httpMetadata: { contentType: "application/json" },
      });
    },
  };
}

/** 分块封存后不可变。上次已写、DO 却未收到响应时，只确认相同内容。 */
export async function putNewArchiveChunk(
  bucket: R2Bucket,
  key: string,
  value: unknown,
): Promise<void> {
  const body = JSON.stringify(value);
  const written = await bucket.put(key, body, {
    httpMetadata: { contentType: "application/json" },
    onlyIf: new Headers({ "If-None-Match": "*" }),
  });
  if (written !== null) return;
  const existing = await bucket.get(key);
  if (existing === null || (await existing.text()) !== body) {
    throw new Error("immutable archive chunk already exists with different content");
  }
}

/** 行情归档的角色（`vars.ARCHIVE_ROLE`）：只有 `collector`（production）采集并写桶，其余一律只读。 */
export function isArchiveCollector(env: { readonly ARCHIVE_ROLE: string }): boolean {
  return env.ARCHIVE_ROLE === "collector";
}

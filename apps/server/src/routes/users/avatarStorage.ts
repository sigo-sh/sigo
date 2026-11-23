import type { AvatarStore } from "@sigla/users/server";

import type { Env } from "../../bindings";

/** 用户头像对象 key 前缀；`deleteAllFor` 与上传写入共用这一个约定。 */
const avatarPrefix = (userId: string) => `avatars/${userId}/`;

/** R2 单次批量删除上限。 */
const R2_DELETE_BATCH = 1000;

/** key → 公开 URL：`<公开媒体 origin>/<key>`；origin 缺失时只有真正取 URL 才失败，不连累不读头像的调用方。 */
export function avatarUrlResolver(env: Pick<Env, "MEDIA_PUBLIC_ORIGIN">) {
  return (key: string): string => {
    const origin = env.MEDIA_PUBLIC_ORIGIN?.replace(/\/+$/, "");
    if (!origin) throw new Error("MEDIA_PUBLIC_ORIGIN missing");
    return `${origin}/${key}`;
  };
}

/** users 的头像存储端口在 R2 上的实现（ADR-0083：Worker 写、公开读走 R2 自定义域）。 */
export function r2AvatarStore(bucket: R2Bucket, avatarUrlOf: (key: string) => string): AvatarStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, bytes, {
        httpMetadata: {
          contentType,
          // key 带随机段、不可变：长缓存安全。
          cacheControl: "public, max-age=31536000, immutable",
        },
      });
    },
    async delete(key) {
      await bucket.delete(key);
    },
    async deleteAllFor(userId) {
      let cursor: string | undefined;
      do {
        const page = await bucket.list({
          prefix: avatarPrefix(userId),
          limit: R2_DELETE_BATCH,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (page.objects.length > 0) await bucket.delete(page.objects.map((object) => object.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor !== undefined);
    },
    avatarUrlOf,
  };
}

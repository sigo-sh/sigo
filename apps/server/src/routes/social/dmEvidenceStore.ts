// 私信举报的图片证据副本（SIGLA-2147）：举报时把原图复制到 `dm-evidence/<reportId>/<position>`，
// 之后发送者撤回 / 双方清空 / 孤儿清扫删原件都不影响复核。私有桶，只有 Worker 能读。
import type { DmEvidenceStore, DmMessageSnapshot } from "@sigla/social/server";

export function createDmEvidenceStore(bucket: R2Bucket | undefined): DmEvidenceStore {
  return {
    async preserve(reportId, attachments: DmMessageSnapshot["attachments"]) {
      if (bucket === undefined)
        return attachments.map((attachment) => ({
          position: attachment.position,
          mime: attachment.mime,
          size: attachment.size,
          width: attachment.width,
          height: attachment.height,
          evidenceKey: null,
        }));
      return Promise.all(
        attachments.map(async (attachment) => {
          const object = await bucket.get(attachment.objectKey);
          if (object === null)
            return {
              position: attachment.position,
              mime: attachment.mime,
              size: attachment.size,
              width: attachment.width,
              height: attachment.height,
              evidenceKey: null,
            };
          const evidenceKey = `dm-evidence/${reportId}/${attachment.position}`;
          await bucket.put(evidenceKey, object.body, {
            httpMetadata: {
              contentType: attachment.mime,
              cacheControl: "private, max-age=31536000, immutable",
            },
          });
          return {
            position: attachment.position,
            mime: attachment.mime,
            size: attachment.size,
            width: attachment.width,
            height: attachment.height,
            evidenceKey,
          };
        }),
      );
    },

    async discard(keys) {
      if (bucket === undefined) return;
      await Promise.allSettled(keys.map((key) => bucket.delete(key)));
    },
  };
}

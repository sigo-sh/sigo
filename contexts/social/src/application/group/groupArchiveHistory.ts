// 冷历史的读（ADR-0279 §7，SIGLA-2296）：Worker 按群 DO 给的读计划直读 R2 段，消息正文不经群 DO。
// 段内容不可变，抹除在这里再应用一遍（还没重写进段的那些立即生效）；图片按群 DO 同一口径签公开 URL。
import {
  groupArchiveErasuresOf,
  redactGroupArchivedMessages,
  type GroupArchivedMessage,
  type GroupArchiveReadPlan,
} from "../../domain/group/groupArchive";
import {
  groupMediaRefOf,
  groupMediaSignable,
  groupMediaUrlExpiry,
  type GroupMediaUrlClaims,
} from "../../domain/group/groupMedia";
import { foldGroupHeldMessage } from "../../domain/group/groupModeration";
import type { GroupMessagePage, GroupMessageView } from "../../domain/value-objects/groupProtocol";

export interface GroupArchiveReader {
  /** 一段的记录；对象已不在（段被重写、旧对象删了）= null。 */
  readSegment(key: string): Promise<readonly GroupArchivedMessage[] | null>;
  /** 签一条公开读 URL；没有密钥 = null（客户端走会话读）。 */
  signMedia(claims: GroupMediaUrlClaims): Promise<string | null>;
  readonly nowMs: number;
}

async function viewOf(
  plan: GroupArchiveReadPlan,
  record: GroupArchivedMessage,
  reader: GroupArchiveReader,
): Promise<GroupMessageView> {
  const { moderation, attachments, ...view } = record;
  const signable = groupMediaSignable({
    visibility: plan.visibility,
    audience: plan.audience,
    moderation,
    deleted: record.deletedAt !== null,
  });
  const expiresAt = groupMediaUrlExpiry(reader.nowMs);
  return foldGroupHeldMessage(
    {
      ...view,
      moderation,
      attachments: await Promise.all(
        attachments.map(async ({ objectKey, ...attachment }) => {
          const ref = signable ? groupMediaRefOf(plan.groupId, objectKey) : null;
          const url =
            ref === null
              ? null
              : await reader.signMedia({
                  groupId: plan.groupId,
                  messageId: record.id,
                  position: attachment.position,
                  ref,
                  expiresAt,
                });
          return { ...attachment, url };
        }),
      ),
    },
    plan.viewerId,
  );
}

/**
 * 按读计划从 R2 段里取 `before` 之前的至多 `need` 条（按 seq 正序），`hasOlder` 由多拿的那一条判断。
 * 任一段读不到 = `STALE`（读计划过期：调用方重新向群 DO 要一次）。
 */
export async function readGroupArchivePage(
  plan: GroupArchiveReadPlan,
  reader: GroupArchiveReader,
): Promise<GroupMessagePage | "STALE"> {
  const segments = await Promise.all(
    plan.segments.map((segment) => reader.readSegment(segment.key)),
  );
  if (segments.some((records) => records === null)) return "STALE";
  const erasures = groupArchiveErasuresOf({ seqs: plan.erasedSeqs, senders: plan.erasedSenders });
  const newestFirst = segments
    .flatMap((records) => redactGroupArchivedMessages(records ?? [], erasures).records)
    .filter((record) => record.seq < plan.before)
    .sort((a, b) => b.seq - a.seq);
  const page = newestFirst.slice(0, plan.need).reverse();
  return {
    messages: await Promise.all(page.map((record) => viewOf(plan, record, reader))),
    hasOlder: newestFirst.length > plan.need,
  };
}

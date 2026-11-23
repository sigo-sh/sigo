// 申诉成立后的撤销（ADR-0282 §5，SIGLA-2311 / SIGLA-2344）：只回滚仍可回滚的处置。
//  * 待审 → 恢复可见；禁言 → 解除；封禁 → 解封；社交撤权由 Worker 侧另走设置写回。
//  * 删消息 → 用治理审计里的消息快照把热窗口那一行恢复（正文、卡片、提及、链接）；图片对象在删除时已回收、
//    已归档的消息段已重写，这两种恢复不了，只记审计并返回 false。
//  * 移出没有可撤的状态（对方可自行再加入），只记误判。
import type {
  GroupModerationActor,
  GroupModerationReason,
} from "../../../domain/group/groupModeration";
import type { DispositionKind } from "../../../domain/reports/dispositions";
import type { ChannelAudience } from "../../../domain/social.types";
import type { GroupMessageView } from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage } from "../../../infrastructure/sqlite/sqlStorage";
import { groupChannelAudience, groupMessageArchived } from "../groupArchive";
import { projectGroupMembership } from "../groupAuthority";
import { findGroupMessage } from "../groupMessages";
import { writeGroupGovernanceAudit } from "./groupGovernanceStore";

/** 撤销结果：恢复了消息时带上变更后的那条与频道受众，群 DO 据此推给在线连接。 */
export interface ReverseGroupDispositionOutcome {
  readonly reversed: boolean;
  readonly message: GroupMessageView | null;
  readonly audience: ChannelAudience | null;
}

interface RemovedSnapshot {
  readonly body: string | null;
  readonly card: { readonly payload: unknown } | null;
  readonly mentions: readonly unknown[];
  readonly cashtags: readonly unknown[];
  readonly links: readonly unknown[];
}

/** 删消息时治理审计存下的快照（最近一次删除那条）；没有 → null。 */
function removedSnapshotOf(
  storage: ChannelStorage,
  channelId: string,
  seq: number,
): RemovedSnapshot | null {
  const row = storage.sql
    .exec<{ message_snapshot_json: string | null }>(
      `SELECT message_snapshot_json FROM group_governance_audit
       WHERE action = 'message_remove' AND channel_id = ? AND seq = ? AND message_snapshot_json IS NOT NULL
       ORDER BY created_at DESC, audit_id DESC LIMIT 1`,
      channelId,
      seq,
    )
    .toArray()[0];
  if (row?.message_snapshot_json == null) return null;
  return JSON.parse(row.message_snapshot_json) as RemovedSnapshot;
}

/** 热窗口里被审核删除的那一行按快照恢复；已归档 / 没快照 / 不是审核删除 → false。 */
function restoreRemovedMessage(storage: ChannelStorage, channelId: string, seq: number): boolean {
  if (groupMessageArchived(storage, channelId, seq)) return false;
  const snapshot = removedSnapshotOf(storage, channelId, seq);
  if (snapshot === null) return false;
  const restored = storage.sql
    .exec<{ seq: number }>(
      `UPDATE group_messages SET body = ?, card_payload_json = ?, mentions_json = ?, cashtags_json = ?, links_json = ?,
         moderation = 'visible', held_at = NULL, deleted_at = NULL
       WHERE channel_id = ? AND seq = ? AND moderation = 'removed' RETURNING seq`,
      snapshot.body,
      snapshot.card === null ? null : JSON.stringify(snapshot.card.payload),
      snapshot.mentions.length === 0 ? null : JSON.stringify(snapshot.mentions),
      (snapshot.cashtags ?? []).length === 0 ? null : JSON.stringify(snapshot.cashtags),
      snapshot.links.length === 0 ? null : JSON.stringify(snapshot.links),
      channelId,
      seq,
    )
    .toArray();
  return restored.length > 0;
}

export interface ReverseGroupDispositionInput {
  readonly actor: GroupModerationActor;
  readonly kind: DispositionKind;
  readonly targetUserId: string | null;
  readonly channelId: string | null;
  readonly seq: number | null;
  readonly reason: GroupModerationReason;
  readonly now: string;
}

export function reverseGroupDisposition(
  storage: ChannelStorage,
  input: ReverseGroupDispositionInput,
): ReverseGroupDispositionOutcome {
  let reversed = false;
  if (input.kind === "message_remove" && input.channelId !== null && input.seq !== null) {
    reversed = restoreRemovedMessage(storage, input.channelId, input.seq);
    writeGroupGovernanceAudit(storage, {
      action: "message_release",
      actor: input.actor,
      targetUserId: input.targetUserId,
      channelId: input.channelId,
      seq: input.seq,
      messageId: null,
      reason: input.reason,
      detail: reversed ? "appeal accepted: message restored" : "appeal accepted",
      expiresAt: null,
      messageSnapshot: null,
      now: input.now,
    });
    return messageOutcome(storage, reversed, input.channelId, input.seq);
  }
  if (input.kind === "message_hold" && input.channelId !== null && input.seq !== null) {
    const existing = storage.sql
      .exec<{ moderation: string }>(
        "SELECT moderation FROM group_messages WHERE channel_id = ? AND seq = ?",
        input.channelId,
        input.seq,
      )
      .toArray()[0];
    if (existing?.moderation === "held") {
      storage.sql.exec(
        "UPDATE group_messages SET moderation = 'visible', held_at = NULL WHERE channel_id = ? AND seq = ?",
        input.channelId,
        input.seq,
      );
      reversed = true;
    }
    writeGroupGovernanceAudit(storage, {
      action: "message_release",
      actor: input.actor,
      targetUserId: input.targetUserId,
      channelId: input.channelId,
      seq: input.seq,
      messageId: null,
      reason: input.reason,
      detail: "appeal accepted",
      expiresAt: null,
      messageSnapshot: null,
      now: input.now,
    });
    return messageOutcome(storage, reversed, input.channelId, input.seq);
  }
  if (input.kind === "member_timeout" && input.targetUserId !== null) {
    const row = storage.sql
      .exec<{ timed_out_until: string | null }>(
        "SELECT timed_out_until FROM group_members WHERE user_id = ?",
        input.targetUserId,
      )
      .toArray()[0];
    if (row !== undefined && row.timed_out_until !== null) {
      storage.sql.exec(
        "UPDATE group_members SET timed_out_until = NULL WHERE user_id = ?",
        input.targetUserId,
      );
      projectGroupMembership(storage, input.targetUserId, Date.parse(input.now));
      reversed = true;
    }
  } else if (input.kind === "member_ban" && input.targetUserId !== null) {
    const removed = storage.sql
      .exec<{ user_id: string }>(
        "DELETE FROM group_bans WHERE user_id = ? RETURNING user_id",
        input.targetUserId,
      )
      .toArray();
    reversed = removed.length > 0;
  }
  if (input.kind === "member_timeout" || input.kind === "member_ban") {
    writeGroupGovernanceAudit(storage, {
      action: "member_unban",
      actor: input.actor,
      targetUserId: input.targetUserId,
      channelId: null,
      seq: null,
      messageId: null,
      reason: input.reason,
      detail: "appeal accepted",
      expiresAt: null,
      messageSnapshot: null,
      now: input.now,
    });
  }
  return { reversed, message: null, audience: null };
}

function messageOutcome(
  storage: ChannelStorage,
  reversed: boolean,
  channelId: string,
  seq: number,
): ReverseGroupDispositionOutcome {
  if (!reversed) return { reversed, message: null, audience: null };
  return {
    reversed,
    message: findGroupMessage(storage, channelId, seq),
    audience: groupChannelAudience(storage, channelId),
  };
}

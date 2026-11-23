// 处置记录与申诉撤销（SIG-42，从壳的 `dispositions.ts` / `appealRevocation.ts` 搬来；SIGLA-2311 / 2344）。
//  * 记录：群 staff / 运营动作成功后落一条 `content_dispositions`，让被处置者能凭通知申诉、复核人看到原处置。
//    处置本身已经在群 DO / 社交设置里生效；写失败只记日志，不回滚原动作。
//  * 撤销：申诉成立时把处置行映射回权威动作——群内动作 → 群 DO `reverseDisposition`；社交撤权 → 解除撤权通路；
//    私信消息删除 / 待审 → 会话 DO 改回可见。移出没有可撤的状态、已归档 / 已回收的部分无法恢复，回 false。
import {
  isGroupModerationReason,
  type GroupModerationReason,
} from "../../domain/group/groupModeration";
import {
  dispositionOf,
  groupDispositionReviewScope,
  type ContentDisposition,
  type DispositionDraft,
  type DispositionKind,
} from "../../domain/reports/dispositions";

/** `dispositionId` 缺省 = 现生成。 */
export type DispositionInput = Omit<DispositionDraft, "dispositionId"> & {
  readonly dispositionId?: string;
};

/** 处置记录存储端口（D1 实现：`createD1DispositionStore`）。 */
export interface DispositionStore {
  insert(disposition: ContentDisposition): Promise<void>;
  /** 群目录投影里的来源；没投影 = null。 */
  groupOriginOf(groupId: string): Promise<string | null>;
  /** 该用户仍生效（未撤销）的社交撤权处置 ID。 */
  activeSocialSuspensionIds(userId: string): Promise<readonly string[]>;
  markRevoked(input: {
    readonly dispositionId: string;
    readonly revokedBy: string;
    readonly falsePositive: boolean;
    readonly now: string;
  }): Promise<void>;
}

/** 撤销人：运营（运营台申诉复核）或本群 admin（自建群申诉复核）。 */
export interface DispositionReviewer {
  readonly kind: "operator" | "group_member";
  readonly id: string;
}

/** 撤销要回到的权威：群 DO、私信会话 DO、社交撤权通路（都在壳里装配）。 */
export interface DispositionAuthorities {
  /** 解除社交撤权（设置 + 所有会话 / 群镜像）。 */
  liftSocialSuspension(userId: string): Promise<void>;
  /** 私信消息改回可见；会话 / 消息不在或没变 = false。 */
  releaseDirectMessage(conversationId: string, messageId: string): Promise<boolean>;
  /** 群 DO 回滚一条群内处置；群 DO 未绑定 / 拒绝 / 无可回滚 = false。 */
  reverseGroupDisposition(
    groupId: string,
    input: {
      readonly kind: DispositionKind;
      readonly targetUserId: string | null;
      readonly channelId: string | null;
      readonly seq: number | null;
      readonly reason: GroupModerationReason;
      readonly now: string;
      readonly userId?: string;
      readonly operatorId?: string;
    },
  ): Promise<boolean>;
}

export interface DispositionRecordsDependencies {
  /** 按调用现取（SOCIAL_DB 未绑定时由壳在真用到时失败）。 */
  readonly store: () => DispositionStore;
  readonly authorities: DispositionAuthorities;
  readonly newUlid: () => string;
  readonly log: (event: string, fields: Record<string, unknown>) => void;
}

export interface DispositionRecordsService {
  /** 落一条处置；写失败只记日志，照样回处置（调用方拿它的 ID 回给客户端 / 写审计）。 */
  record(input: DispositionInput): Promise<ContentDisposition>;
  /** 群内处置的复核范围：自建群归本群 admin，其余归运营。 */
  reviewScopeOf(groupId: string): Promise<"ops" | "group">;
  /**
   * 运营直接解除社交撤权：把仍生效的 social_suspend 处置标为已撤销（不是误判；申诉成立另走 `revoke`）。
   * 返回标记的条数。
   */
  closeSocialSuspensions(userId: string, revokedBy: string, now: string): Promise<number>;
  /** 申诉成立时撤销原处置；返回是否真的回滚了原动作。 */
  revoke(
    disposition: ContentDisposition,
    reviewer: DispositionReviewer,
    nowMs: number,
  ): Promise<boolean>;
}

export function createDispositionRecords(
  deps: DispositionRecordsDependencies,
): DispositionRecordsService {
  return {
    async record(input) {
      const disposition = dispositionOf({
        ...input,
        dispositionId: input.dispositionId ?? deps.newUlid(),
      });
      try {
        await deps.store().insert(disposition);
      } catch (error) {
        // 处置已经在权威生效；申诉入口写失败不回滚原动作，只记结构化日志。
        deps.log("content_disposition_write_failed", {
          dispositionId: disposition.dispositionId,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
      return disposition;
    },

    async reviewScopeOf(groupId) {
      return groupDispositionReviewScope(await deps.store().groupOriginOf(groupId));
    },

    async closeSocialSuspensions(userId, revokedBy, now) {
      const store = deps.store();
      const ids = await store.activeSocialSuspensionIds(userId);
      for (const dispositionId of ids)
        await store.markRevoked({ dispositionId, revokedBy, falsePositive: false, now });
      return ids.length;
    },

    async revoke(disposition, reviewer, nowMs) {
      const targetUserId = disposition.targetUserId;
      if (disposition.kind === "social_suspend") {
        if (targetUserId === null) return false;
        await deps.authorities.liftSocialSuspension(targetUserId);
        return true;
      }
      if (
        disposition.targetGroupId === null &&
        (disposition.kind === "message_remove" || disposition.kind === "message_hold")
      ) {
        if (disposition.targetChannelId === null || disposition.targetMessageId === null)
          return false;
        return deps.authorities.releaseDirectMessage(
          disposition.targetChannelId,
          disposition.targetMessageId,
        );
      }
      if (disposition.targetGroupId === null) return false;
      return deps.authorities.reverseGroupDisposition(disposition.targetGroupId, {
        kind: disposition.kind,
        targetUserId,
        channelId: disposition.targetChannelId,
        seq: disposition.targetSeq,
        reason: isGroupModerationReason(disposition.reason) ? disposition.reason : "other",
        now: new Date(nowMs).toISOString(),
        ...(reviewer.kind === "operator" ? { operatorId: reviewer.id } : { userId: reviewer.id }),
      });
    },
  };
}

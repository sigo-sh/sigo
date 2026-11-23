/**
 * 社交撤权 / 解除的共用写路径（ADR-0282 §8）：SOCIAL_DB 设置 + 所有私信会话镜像 + 所有群 DO 镜像。
 * 运营撤权接口、举报详情里的「社交撤权」动作与申诉成立后的解除共用这一份。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  createD1SocialSettingsRepository,
  listDirectConversationIds,
  listGroupMembershipIds,
  setDmSuspension,
} from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import { socialDatabase } from "./opsHttp";

export async function applySocialSuspension(
  c: Context<ServerEnv>,
  input: {
    readonly userId: string;
    readonly suspended: boolean;
    readonly reason: string;
    /** 群通知与 D1 处置共享的 ID（解封 / 申诉撤销时不需要）。 */
    readonly noticeId?: string;
    /** 撤权到期时刻（ADR-0283 §5：审核员 ≤ 30 天；null = 无期限，仅运营主管及以上）。 */
    readonly until?: string | null;
  },
): Promise<{ readonly suspended: boolean; readonly suspendedAt: string | null }> {
  const social = socialDatabase(c);
  const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
  if (!conversations) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const result = await setDmSuspension(
    {
      settings: createD1SocialSettingsRepository(social),
      conversations: (target) => listDirectConversationIds(social, target),
      host: {
        setMemberSuspended: async (conversationId, target, suspended, until) => {
          await conversations.getByName(conversationId).setSuspended(target, suspended, until);
        },
      },
    },
    input.userId,
    input.suspended,
    c.get("nowMs"),
    input.until ?? null,
  );
  // 单个群推送失败只影响那一屏的实时性：设置已落库，下次领票刷新快照；不因此让撤权接口失败。
  const groups = c.env.SOCIAL_GROUP;
  if (groups) {
    const groupIds = await listGroupMembershipIds(social, input.userId);
    const now = new Date(c.get("nowMs")).toISOString();
    await Promise.allSettled(
      groupIds.map((groupId) =>
        groups.getByName(groupId).applySocialSuspension({
          userId: input.userId,
          suspended: input.suspended,
          until: input.suspended ? (input.until ?? null) : null,
          ...(input.noticeId === undefined ? {} : { noticeId: input.noticeId }),
          now,
        }),
      ),
    );
  }
  return result;
}

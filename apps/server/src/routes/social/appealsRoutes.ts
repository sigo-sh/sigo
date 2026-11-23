/**
 * 用户侧申诉（ADR-0282 §5，SIGLA-2311）：每个处置限一次、7 天内提出。
 * 群内通知是身份凭证（只查本人通知），处置行给出原因 / 期限 / 复核范围。
 * 自建群 staff 的处置进本群 admin 队列，其余进运营队列。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import { APPEALS_API_BASE, myAppealsEndpoint, submitAppealEndpoint } from "@sigla/social/contract";
import {
  createD1ModerationAppealRepository,
  dispositionFromNotice,
  submitAppeal,
  type ContentDisposition,
} from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import { actorOf, requireActor } from "./socialAuth";

export const appealsRoutes = new Hono<ServerEnv>();

const mount = { base: APPEALS_API_BASE } as const;
const authed = { ...mount, before: requireActor } as const;

function appealBindings(c: Context<ServerEnv>) {
  const database = c.env.SOCIAL_DB;
  const groups = c.env.SOCIAL_GROUP;
  if (!database || !groups) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return {
    groups,
    repository: createD1ModerationAppealRepository(database.withSession("first-primary")),
  };
}

/** 我的申诉；壳按 dispositionId 与群通知对应。 */
mountEndpoint(
  appealsRoutes,
  myAppealsEndpoint,
  async ({ limit }, c) => {
    const actor = actorOf(c);
    const { repository } = appealBindings(c);
    return { appeals: await repository.listAppealsForUser(actor, limit ?? 50) };
  },
  authed,
);

/**
 * 提交申诉，两种入口：群通知（`groupId` + `noticeId`，通知即身份凭证）；或直接给处置 ID（私信消息的运营处置没有群通知，
 * SIGLA-2344）——这时由用例核对申诉人就是被处置者。
 */
mountEndpoint(
  appealsRoutes,
  submitAppealEndpoint,
  async (body, c) => {
    const actor = actorOf(c);
    const { groups, repository } = appealBindings(c);
    let disposition: ContentDisposition;
    if (body.dispositionId !== undefined) {
      const stored = await repository.findDisposition(body.dispositionId);
      if (stored === null) throw new HTTPException(404, { message: "NOTICE_NOT_FOUND" });
      disposition = stored;
    } else {
      // 契约的 refine 保证另一入口两项齐全。
      const groupId = body.groupId ?? "";
      const noticeId = body.noticeId ?? "";
      const notices = await groups.getByName(groupId).notices(actor, 50);
      const notice = notices.find((candidate) => candidate.noticeId === noticeId);
      if (notice === undefined) throw new HTTPException(404, { message: "NOTICE_NOT_FOUND" });
      const stored = await repository.findDisposition(noticeId);
      disposition = stored ?? dispositionFromNotice(notice, { groupId, userId: actor });
      if (stored === null) {
        // AutoMod 通知没有处置行：补一条 system 处置，运营复核后仍能回写撤销与误判标。
        await repository.insertDisposition(disposition);
      }
    }
    const result = await submitAppeal(
      { appeals: repository },
      {
        disposition,
        appellantId: actor,
        message: body.message,
        now: new Date(c.get("nowMs")).toISOString(),
        // 群通知已证明「这条处置通知发给本人」；直接给处置 ID 时由用例核对申诉人就是被处置者。
        fromNotice: body.dispositionId === undefined,
      },
    );
    if ("error" in result)
      throw new HTTPException(result.error === "NOT_TARGET" ? 403 : 409, { message: result.error });
    return { appeal: result.appeal };
  },
  authed,
);

/**
 * 群资料（SIGLA-2329）：简介、图标上传 / 清除 / 公开读、公开 ↔ 私密切换的副作用。
 * 私密 → 公开：待审入群申请自动批准、全部邀请链接作废；公开 → 私密：在线访客被断开、访客读不到。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { GROUP_REVOKED_FRAME } from "@sigla/social/contract";
import { type GroupView } from "@sigla/social/server";

import { app, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  claimGuestTicket,
  connectGuest,
  createGroup,
  createInviteLink,
  createPrivateGroup,
  groupUser,
  groupView,
  invitePreview,
  joinByInvite,
  joinGroup,
  joinRequests,
  resetGroups,
  resetSocial,
  social,
  TINY_PNG,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

/** 直打 Worker 入口（与测试摆设同一 `app.request`）：图标上传是二进制体、读是免登录 GET。 */
function raw(path: string, init: RequestInit = {}) {
  return app.request(path, init, runtime);
}

describe("群简介", () => {
  it(
    "admin 可改、清空；超 300 字拒 INVALID_DESCRIPTION；member 403；视图带回",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);

      const set = await social(
        `/groups/${groupId}`,
        "PATCH",
        { description: "  Funding plays.\nWeekly recap.  " },
        owner.token,
      );
      expect(set.status).toBe(200);
      expect((await set.json<GroupView>()).description).toBe("Funding plays.\nWeekly recap.");
      expect((await groupView(member, groupId)).description).toBe("Funding plays.\nWeekly recap.");

      const tooLong = await social(
        `/groups/${groupId}`,
        "PATCH",
        { description: "x".repeat(301) },
        owner.token,
      );
      expect(tooLong.status).toBe(400);
      expect(await tooLong.json()).toEqual({ error: "INVALID_DESCRIPTION" });
      expect(
        (await social(`/groups/${groupId}`, "PATCH", { description: "x".repeat(300) }, owner.token))
          .status,
      ).toBe(200);
      expect(
        (await social(`/groups/${groupId}`, "PATCH", { description: "hi" }, member.token)).status,
      ).toBe(403);
      const cleared = await social(`/groups/${groupId}`, "PATCH", { description: "" }, owner.token);
      expect((await cleared.json<GroupView>()).description).toBeNull();
    },
    TIMEOUT_MS,
  );
});

describe("群图标", () => {
  it(
    "admin 上传 → 视图带读路径、免登录公开读（永久缓存）；换图删旧对象；清除回 null；member 403；非图片 415",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      const upload = (user: { token: string }, body: Uint8Array) =>
        raw(`/api/social/v1/groups/${groupId}/icon`, {
          method: "POST",
          body: body as unknown as BodyInit,
          headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "image/png" },
        });

      expect((await upload(member, TINY_PNG)).status).toBe(403);
      expect((await upload(owner, new TextEncoder().encode("not an image"))).status).toBe(415);
      const first = await upload(owner, TINY_PNG);
      expect(first.status).toBe(201);
      const { iconUrl } = await first.json<{ iconUrl: string }>();
      expect(iconUrl).toMatch(new RegExp(`^/api/social/v1/groups/${groupId}/icon/[0-9A-Z]{26}$`));
      expect((await groupView(member, groupId)).iconUrl).toBe(iconUrl);

      const read = await raw(iconUrl);
      expect(read.status).toBe(200);
      expect(read.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
      await read.arrayBuffer();

      const second = await upload(owner, TINY_PNG);
      const { iconUrl: next } = await second.json<{ iconUrl: string }>();
      expect(next).not.toBe(iconUrl);
      expect((await raw(iconUrl)).status).toBe(404);

      const removed = await social(`/groups/${groupId}/icon`, "DELETE", undefined, owner.token);
      expect(removed.status).toBe(200);
      expect((await groupView(owner, groupId)).iconUrl).toBeNull();
      expect((await raw(next)).status).toBe(404);
    },
    TIMEOUT_MS,
  );
});

describe("公开 ↔ 私密切换", () => {
  it(
    "私密转公开：待审申请自动批准入群、全部邀请链接作废、审批开关清零；member 不能切",
    async () => {
      const owner = await groupUser();
      const applicantA = await groupUser();
      const applicantB = await groupUser();
      const { groupId } = await createPrivateGroup(owner, { approvalRequired: true });
      const linkA = await createInviteLink(owner, groupId);
      const linkB = await createInviteLink(owner, groupId, { ttl: "never" });
      expect((await joinByInvite(applicantA, linkA.token)).status).toBe(200);
      expect((await joinByInvite(applicantB, linkB.token)).status).toBe(200);
      expect(await joinRequests(owner, groupId)).toHaveLength(2);
      expect(
        (await social(`/groups/${groupId}`, "PATCH", { visibility: "public" }, applicantA.token))
          .status,
      ).toBe(403);

      const switched = await social(
        `/groups/${groupId}`,
        "PATCH",
        { visibility: "public" },
        owner.token,
      );
      expect(switched.status).toBe(200);
      const view = await switched.json<GroupView>();
      expect(view).toMatchObject({ visibility: "public", memberCount: 3, approvalRequired: false });
      expect(await joinRequests(owner, groupId)).toHaveLength(0);
      expect((await groupView(applicantA, groupId)).myRole).toBe("member");
      expect((await groupView(applicantB, groupId)).myRole).toBe("member");

      const links = await social(`/groups/${groupId}/invite-links`, "GET", undefined, owner.token);
      const listed = await links.json<readonly { active: boolean; revokedAt: string | null }[]>();
      expect(listed).toHaveLength(2);
      expect(listed.every((link) => !link.active && link.revokedAt !== null)).toBe(true);
      const preview = await invitePreview(linkA.token);
      expect(preview.status).toBe(200);
      expect(await preview.json()).toMatchObject({ valid: false, error: "INVITE_REVOKED" });
      // 访客现在能读。
      expect((await claimGuestTicket(groupId)).status).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "公开转私密：在线访客收撤权帧并断开，之后访客读不到；成员留下；可一次带上审批开关",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      const guest = await connectGuest(groupId);
      if (guest.socket === null) throw new Error("guest not live");

      const switched = await social(
        `/groups/${groupId}`,
        "PATCH",
        { visibility: "private", approvalRequired: true },
        owner.token,
      );
      expect(switched.status).toBe(200);
      expect(await switched.json<GroupView>()).toMatchObject({
        visibility: "private",
        approvalRequired: true,
        memberCount: 2,
      });
      const frame = await guest.socket.next<{ type: string; reason: string }>(
        (item) => item.type === GROUP_REVOKED_FRAME,
      );
      expect(frame.reason).toBe("private");
      expect(await guest.socket.closed).toBe(4001);
      expect((await claimGuestTicket(groupId)).status).toBe(404);
      expect((await social(`/groups/${groupId}`, "GET")).status).toBe(404);
      expect((await groupView(member, groupId)).myRole).toBe("member");
    },
    TIMEOUT_MS,
  );
});

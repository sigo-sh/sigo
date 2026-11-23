/**
 * 群进会话列表（ADR-0281 §3 / §5，SIGLA-2290）在真 workerd 里的端到端：
 * 加入时游标从群头起（不把历史算成未读）、群头接口只认本人收件箱里的成员关系（不信客户端给的群列表）、
 * 退出后条目消失、收件箱 WS 的 markGroupRead 多设备同步。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { resetUsers } from "../users/testing/pairingTestKit";
import { connectInbox, resetSocial, type InboxFrameShape } from "./testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupUser,
  joinGroup,
  leaveGroup,
  resetGroups,
  sendGroupText,
  social,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

interface GroupFrameShape extends InboxFrameShape {
  groups?: readonly {
    groupId: string;
    entry: { reads: readonly { channelId: string; readSeq: number }[]; name: string } | null;
  }[];
}

async function groupHeads(user: { token: string }): Promise<{
  groups: readonly { groupId: string; name: string; channels: readonly { lastSeq: number }[] }[];
}> {
  const response = await social("/inbox/group-heads", "GET", undefined, user.token);
  expect(response.status).toBe(200);
  return response.json();
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

describe("群进会话列表", () => {
  it(
    "加入时游标从当时 head 起：历史消息不算未读；群头只给成员",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const c = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a, "BTC desk");
      const { socket } = await connectGroup(a, groupId);
      await sendGroupText(socket, defaultChannelId, "before b joins");
      expect((await joinGroup(b, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);

      const heads = await groupHeads(b);
      expect(heads.groups).toMatchObject([
        {
          groupId,
          name: "BTC desk",
          channels: [{ lastSeq: 1 }],
          // 自建群：无群键、不挂官方，壳画人群图标（SIGLA-2332）。
          groupKey: null,
          official: false,
          iconUrl: null,
        },
      ]);
      // 游标在加入时就从 head 开始 → 未读 0（客户端按 lastSeq − readSeq 算）。
      const { socket: inboxSocket, sync } = await connectInbox(b);
      const frame = sync as GroupFrameShape;
      expect(frame.groups).toMatchObject([
        { groupId, entry: { reads: [{ channelId: defaultChannelId, readSeq: 1 }] } },
      ]);
      inboxSocket.close();

      // 非成员：接口不收客户端给的群列表（契约入参严格，多带参数 = 400，ADR-0319 §4），只按本人收件箱读。
      const probe = await social(`/inbox/group-heads?groups=${groupId}`, "GET", undefined, c.token);
      expect(probe.status).toBe(400);
      const own = await social("/inbox/group-heads", "GET", undefined, c.token);
      expect(own.status).toBe(200);
      expect(await own.json()).toEqual({ groups: [], at: expect.any(String) });
    },
    TIMEOUT_MS,
  );

  it(
    "markGroupRead 多设备同步：另一台设备的收件箱 WS 收到更新后的群条目",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a, "Sync desk");
      const { socket } = await connectGroup(a, groupId);
      await sendGroupText(socket, defaultChannelId, "hello");
      expect((await joinGroup(b, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);

      // b 用同一账号连两条收件箱 WS（两台设备）。
      const first = await connectInbox(b);
      const second = await connectInbox(b);
      const before = (first.sync as GroupFrameShape).groups?.[0]?.entry?.reads[0]?.readSeq ?? 0;
      expect(before).toBe(1);
      // 再来一条：群头前进，但我的游标停在上次读到的位置。
      await sendGroupText(socket, defaultChannelId, "second");
      const heads = await groupHeads(b);
      expect(heads.groups[0]?.channels[0]?.lastSeq).toBe(2);

      const result = await first.socket.inboxRpc("markGroupRead", {
        groupId,
        channelId: defaultChannelId,
        seq: 2,
      });
      expect(result.ok).toBe(true);
      // 另一台设备经收件箱 WS 收到同一条已读（多设备同步）。
      const delta = await second.socket.next<GroupFrameShape>(
        (frame) => frame.type === "sigla_inbox_delta",
      );
      expect(delta.groups?.[0]?.entry?.reads).toEqual([
        { channelId: defaultChannelId, readSeq: 2 },
      ]);
      first.socket.close();
      second.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "退出后群条目消失、群头不再返回它",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId } = await createGroup(a, "Leave desk");
      expect((await joinGroup(b, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);
      expect((await groupHeads(b)).groups).toHaveLength(1);

      expect((await leaveGroup(b, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);
      expect((await groupHeads(b)).groups).toEqual([]);

      // 收件箱同步帧里这条被删（客户端据此让条目消失）。
      const { socket, sync } = await connectInbox(b);
      const frame = sync as GroupFrameShape;
      expect(frame.groups ?? []).toEqual([]);
      socket.close();
    },
    TIMEOUT_MS,
  );
});

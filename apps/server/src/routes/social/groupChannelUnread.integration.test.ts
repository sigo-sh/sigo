/**
 * 频道列表与逐频道未读（SIGLA-2329）：服务端两块事实——收件箱按（群, 频道）存的已读游标与提及、群头按频道的
 * 最新序号——经内核 `groupChannelUnreads` 合成频道栏的未读与 @ 数。这里只用真 workerd 产出的两块事实喂计算器。
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { groupChannelUnreads, type GroupHeadsResponse } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import { connectInbox } from "./testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupUser,
  groupView,
  joinGroup,
  relaxGroupRules,
  resetGroups,
  resetSocial,
  sendGroupText,
  social,
  watchChannel,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

describe("逐频道未读", () => {
  it(
    "两个频道各自 lastSeq − 本频道游标；@ 只落在被 @ 的频道；标读只动一个频道",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner, "Desk");
      const created = await social(
        `/groups/${groupId}/channels`,
        "POST",
        { name: "alpha", audience: "members", postPolicy: "everyone" },
        owner.token,
      );
      expect(created.status).toBe(201);
      const { channelId: alphaId } = await created.json<{ channelId: string }>();
      expect((await joinGroup(member, groupId)).status).toBe(200);
      await relaxGroupRules(groupId);
      await flushGroupProjections(groupId);

      const { socket } = await connectGroup(owner, groupId, { watch: defaultChannelId });
      for (const body of ["one", "two", "three"])
        expect(await sendGroupText(socket, defaultChannelId, body)).toMatchObject({ ok: true });
      await watchChannel(socket, alphaId);
      expect(await sendGroupText(socket, alphaId, "plain")).toMatchObject({ ok: true });
      const mention = `@${member.username} look`;
      expect(
        await sendGroupText(socket, alphaId, mention, undefined, undefined, [
          { kind: "user", start: 0, end: member.username.length + 1, userId: member.userId },
        ]),
      ).toMatchObject({ ok: true });
      await flushGroupProjections(groupId);

      const inbox = await connectInbox(member);
      const read = await inbox.socket.inboxRpc("markGroupRead", {
        groupId,
        channelId: defaultChannelId,
        seq: 2,
      });
      expect(read.ok).toBe(true);
      inbox.socket.close();

      const headsResponse = await social("/inbox/group-heads", "GET", undefined, member.token);
      const heads = await headsResponse.json<GroupHeadsResponse>();
      const head = heads.groups.find((group) => group.groupId === groupId);
      const [entry] = await env.SOCIAL_INBOX.getByName(member.userId).groupEntries();
      // 频道顺序取群视图（频道栏的顺序）。
      const channels = (await groupView(member, groupId)).channels.map((channel) => ({
        channelId: channel.channelId,
        lastSeq: head?.channels.find((item) => item.channelId === channel.channelId)?.lastSeq ?? 0,
      }));
      expect(groupChannelUnreads(entry, channels)).toEqual([
        { channelId: defaultChannelId, unreadCount: 1, mentionCount: 0 },
        { channelId: alphaId, unreadCount: 2, mentionCount: 1 },
      ]);
      socket.close();
    },
    TIMEOUT_MS,
  );
});

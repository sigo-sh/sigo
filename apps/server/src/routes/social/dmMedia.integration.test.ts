/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信图片切入点 1（SIGLA-2144，ADR-0252 §18）：真 workerd，两条真实 users 会话经 Worker 入口开会话、
// 上传图片、随消息发送、按消息位置读取；只断言用户可观察的行为（票据、增量帧里的附件、HTTP 状态与字节）。
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { ChannelMessageView, InboxEntryView } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  isChannelDelta,
  isInboxDelta,
  openDm,
  readDmImage,
  resetSocial,
  TINY_PNG,
  uploadDmImage,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;

async function mutualPair(): Promise<[DmUser, DmUser]> {
  const a = await dmUser();
  const b = await dmUser();
  await follow(a, b);
  await follow(b, a);
  return [a, b];
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

describe("上传与发送", () => {
  it(
    "成员上传后随消息发送：双方增量帧都带附件元数据，纯图片消息正文为空、收件箱标记「图片」",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const inboxB = await connectInbox(b);

      const uploaded = await uploadDmImage(a, conversationId);
      const sent = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "",
        attachments: [{ token: uploaded.token }],
      });
      expect(sent.ok).toBe(true);
      const message = (sent.result as { message: ChannelMessageView }).message;
      expect(message.body).toBeNull();
      expect(message.attachments).toEqual([
        {
          position: 0,
          kind: "image",
          mime: "image/png",
          size: TINY_PNG.byteLength,
          width: 1,
          height: 1,
        },
      ]);

      const live = await convB.socket.next<{ type: string; messages: ChannelMessageView[] }>(
        (frame) =>
          isChannelDelta(frame) &&
          (frame["messages"] as ChannelMessageView[]).some(
            (candidate) => candidate.id === message.id && candidate.attachments.length === 1,
          ),
      );
      expect(live.messages[0]?.attachments[0]).toMatchObject({ mime: "image/png", width: 1 });

      await runDurableObjectAlarm(env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId));
      const delivered = await inboxB.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) &&
          (frame["entries"] as InboxEntryView[])[0]?.lastMessageHasImage === true,
      );
      expect(delivered.entries[0]).toMatchObject({ preview: null, lastMessageHasImage: true });

      for (const socket of [convA.socket, convB.socket, inboxB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "非成员读不到；成员读原图与缩略图；撤回后读不到",
    async () => {
      const [a, b] = await mutualPair();
      const outsider = await dmUser();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const uploaded = await uploadDmImage(a, conversationId);
      const sent = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "chart",
        attachments: [{ token: uploaded.token }],
      });
      const message = (sent.result as { message: ChannelMessageView }).message;

      const full = await readDmImage(b, conversationId, message.id);
      expect(full.status).toBe(200);
      expect(full.headers.get("content-type")).toContain("image/png");
      expect(new Uint8Array(await full.arrayBuffer())).toEqual(TINY_PNG);

      const thumb = await readDmImage(b, conversationId, message.id, 0, "thumb");
      expect(thumb.status).toBe(200);
      expect(thumb.headers.get("cache-control")).toContain("private");

      const denied = await readDmImage(outsider, conversationId, message.id);
      expect(denied.status).toBe(404);
      await expect(denied.json()).resolves.toEqual({ error: "MEDIA_NOT_FOUND" });

      const uploadDenied = await uploadDmImage(outsider, conversationId).catch((error) => error);
      expect(uploadDenied).toBeInstanceOf(Error);

      expect((await convA.socket.rpc("unsend", { seq: message.seq })).ok).toBe(true);
      expect((await readDmImage(b, conversationId, message.id)).status).toBe(404);

      convA.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "一条消息最多 4 张；请求未被接受时不能带图；票据只能用一次",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const uploaded = await uploadDmImage(a, conversationId);

      const tooMany = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "",
        attachments: Array.from({ length: 5 }, () => ({ token: uploaded.token })),
      });
      expect(tooMany.error).toBe("INVALID_ATTACHMENT");

      const first = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "",
        attachments: [{ token: uploaded.token }],
      });
      expect(first.ok).toBe(true);

      const reuse = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "",
        attachments: [{ token: uploaded.token }],
      });
      expect(reuse.error).toBe("INVALID_ATTACHMENT");

      // 陌生人请求：接受前只能一条纯文本，带图直接拒。
      const stranger = await dmUser({ established: true });
      const request = await openDm(stranger, a);
      expect(request.mode).toBe("request");
      const convS = await connectConversation(stranger, request.conversationId);
      const uploadedS = await uploadDmImage(stranger, request.conversationId);
      const pending = await convS.socket.rpc("send", {
        messageId: clientUlid(),
        body: "",
        attachments: [{ token: uploadedS.token }],
      });
      expect(pending.error).toBe("REQUEST_PENDING");

      for (const socket of [convA.socket, convS.socket]) socket.close();
    },
    TIMEOUT_MS,
  );
});

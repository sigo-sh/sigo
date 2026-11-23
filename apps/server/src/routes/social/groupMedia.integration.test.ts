/**
 * 群图片（SIGLA-2294，PRD §E）在真 workerd 里：经 Worker 入口上传（魔数 / CSAM / 群 DO 票据 / 私有 R2）→ 随消息发送 →
 * 公开群全体成员频道下发签名 URL（免会话读、公开缓存，过期 / 篡改拒绝）→ 私密群与 held / removed 消息不签、会话读按读者判 →
 * 删消息与过期票据经 outbox 删 R2 对象。只断言用户可观察的响应、帧与桶里的对象。
 */
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GroupHeadsResponse, GroupMessageView } from "@sigla/social/server";

import { clock, resetUsers, runtime, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import {
  addChannel,
  connectGroup,
  createGroup,
  execGroupSql,
  groupAction,
  groupMediaSessionPath,
  groupObjectKeys,
  groupUser,
  historyPage,
  isGroupBatch,
  joinGroup,
  readGroupMedia,
  resetGroups,
  resetSocial,
  sendGroupImages,
  sendGroupText,
  social,
  TINY_PNG,
  uploadGroupImage,
  uploadGroupImageRaw,
  type GroupBatchFrameShape,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  Object.assign(runtime, {
    CSAM_SCANNER_URL: undefined,
    CSAM_SCANNER_TOKEN: undefined,
    SIGLA_ENV: "local",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(runtime, {
    CSAM_SCANNER_URL: undefined,
    CSAM_SCANNER_TOKEN: undefined,
    SIGLA_ENV: "local",
  });
});

/** 建群 + 第二人加入 + 两人都连上并看默认频道。 */
async function groupWithMember() {
  const owner = await groupUser();
  const member = await groupUser();
  const { groupId, defaultChannelId } = await createGroup(owner);
  expect((await joinGroup(member, groupId)).status).toBe(200);
  const ownerConn = await connectGroup(owner, groupId, { watch: defaultChannelId });
  const memberConn = await connectGroup(member, groupId, { watch: defaultChannelId });
  return { owner, member, groupId, channelId: defaultChannelId, ownerConn, memberConn };
}

async function sendImage(
  conn: Awaited<ReturnType<typeof connectGroup>>,
  channelId: string,
  tokens: readonly string[],
  body = "",
): Promise<GroupMessageView> {
  const sent = await sendGroupImages(conn.socket, channelId, tokens, body);
  expect(sent).toMatchObject({ ok: true });
  return (sent.result as { message: GroupMessageView }).message;
}

function bytesOf(response: Response) {
  return response.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

describe("上传与发送", () => {
  it(
    "成员上传后随消息发送：自己与他人都拿到附件，公开群全体成员频道带签名 URL，免会话读到原字节并公开缓存",
    async () => {
      const { owner, groupId, channelId, ownerConn, memberConn } = await groupWithMember();
      const first = await uploadGroupImage(owner, groupId, channelId);
      const second = await uploadGroupImage(owner, groupId, channelId);
      expect(first.token).not.toBe(second.token);

      const message = await sendImage(ownerConn, channelId, [first.token, second.token]);
      // 纯图片消息：正文为空，两张图按发送顺序编号。
      expect(message.body).toBeNull();
      expect(message.attachments.map((attachment) => attachment.position)).toEqual([0, 1]);
      expect(message.attachments[0]).toMatchObject({ mime: "image/png", width: 1, height: 1 });
      expect(message.attachments[0]!.url).toMatch(
        new RegExp(`^/api/social/v1/groups/${groupId}/media/${message.id}/0\\?r=.+&e=\\d+&s=`),
      );
      // 返回体与视图都不含对象 key。
      expect(JSON.stringify(message)).not.toContain("group-media/");

      const batch = await memberConn.socket.next<GroupBatchFrameShape>(
        (frame) => isGroupBatch(frame) && (frame as GroupBatchFrameShape).messages.length > 0,
      );
      const received = batch.messages.find((candidate) => candidate.id === message.id)!;
      expect(received.attachments).toHaveLength(2);
      expect(received.attachments[1]!.url).toBe(message.attachments[1]!.url);

      // 签名读：不带会话。
      const full = await readGroupMedia(received.attachments[0]!.url!);
      expect(full.status).toBe(200);
      expect(full.headers.get("Cache-Control")).toBe("public, max-age=3600");
      expect(full.headers.get("Content-Type")).toBe("image/png");
      expect(await bytesOf(full)).toEqual(TINY_PNG);
      const thumb = await readGroupMedia(`${received.attachments[0]!.url!}&variant=thumb`);
      expect(thumb.status).toBe(200);
      expect(thumb.headers.get("Cache-Control")).toBe("public, max-age=3600");

      // 历史里同一条也带同一窗口的签名 URL；会话读同样可用（签名过期时的回落路径）。
      const page = await historyPage(owner, groupId, channelId);
      expect(page.messages.at(-1)!.attachments[0]!.url).toBe(message.attachments[0]!.url);
      const session = await readGroupMedia(groupMediaSessionPath(groupId, message.id), owner.token);
      expect(session.status).toBe(200);
      expect(session.headers.get("Cache-Control")).toBe("private, max-age=3600");
    },
    TIMEOUT_MS,
  );

  it(
    "带文字说明的图片照常发；群头预览标记有图；纯图片消息预览为空、带图标记",
    async () => {
      const { owner, groupId, channelId, ownerConn } = await groupWithMember();
      const { token } = await uploadGroupImage(owner, groupId, channelId);
      const captioned = await sendImage(ownerConn, channelId, [token], "  chart  ");
      expect(captioned.body).toBe("chart");
      const { token: next } = await uploadGroupImage(owner, groupId, channelId);
      await sendImage(ownerConn, channelId, [next]);
      const heads = await social("/inbox/group-heads", "GET", undefined, owner.token);
      expect(heads.status).toBe(200);
      const head = (await heads.json<GroupHeadsResponse>()).groups.find(
        (group) => group.groupId === groupId,
      );
      expect(head?.latest).toMatchObject({ preview: null, hasImage: true });
    },
    TIMEOUT_MS,
  );

  it(
    "票据一次性、只认本人与本频道；超过 4 张、空正文无图都被拒",
    async () => {
      const { owner, member, groupId, channelId, ownerConn, memberConn } = await groupWithMember();
      const { token } = await uploadGroupImage(owner, groupId, channelId);
      // 别人的票据。
      expect(await sendGroupImages(memberConn.socket, channelId, [token])).toMatchObject({
        ok: false,
        error: "INVALID_ATTACHMENT",
      });
      // 别的频道。
      const other = "ch_01JZ0000000000000000000077";
      await addChannel(groupId, other);
      expect(await sendGroupImages(ownerConn.socket, other, [token])).toMatchObject({
        ok: false,
        error: "INVALID_ATTACHMENT",
      });
      await sendImage(ownerConn, channelId, [token]);
      // 用过一次就没了。
      expect(await sendGroupImages(ownerConn.socket, channelId, [token])).toMatchObject({
        ok: false,
        error: "INVALID_ATTACHMENT",
      });
      const five = await Promise.all(
        Array.from({ length: 5 }, () => uploadGroupImage(member, groupId, channelId)),
      );
      expect(
        await sendGroupImages(
          memberConn.socket,
          channelId,
          five.map((upload) => upload.token),
        ),
      ).toMatchObject({ ok: false, error: "INVALID_ATTACHMENT" });
      expect(await sendGroupText(memberConn.socket, channelId, "")).toMatchObject({
        ok: false,
        error: "INVALID_BODY",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "魔数不是 JPG / PNG / WebP 回 415；非成员领不到票据（403），对象不落桶",
    async () => {
      const { owner, groupId, channelId } = await groupWithMember();
      const gif = new TextEncoder().encode("GIF89a-not-allowed");
      const rejected = await uploadGroupImageRaw(owner, groupId, channelId, gif);
      expect(rejected.status).toBe(415);
      await expect(rejected.json()).resolves.toEqual({ error: "UNSUPPORTED_IMAGE_TYPE" });

      const stranger = await groupUser();
      const denied = await uploadGroupImageRaw(stranger, groupId, channelId);
      expect(denied.status).toBe(403);
      await expect(denied.json()).resolves.toEqual({ error: "NOT_MEMBER" });
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe("CSAM 扫描", () => {
  it(
    "命中回 422 且不落 R2；扫描服务失败与生产未配置都 fail closed 回 503",
    async () => {
      const { owner, groupId, channelId } = await groupWithMember();
      Object.assign(runtime, { CSAM_SCANNER_URL: "https://csam.test/scan" });
      let scanCalls = 0;
      // 快照路径会问 HL（`userFills`）：按 URL 分派，CSAM 的两次响应仍按调用顺序给。
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
        if (!url.startsWith("https://csam.test/")) return new Response("[]", { status: 200 });
        scanCalls += 1;
        return scanCalls === 1
          ? new Response(JSON.stringify({ verdict: "match" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          : new Response("{}", { status: 500 });
      });

      const matched = await uploadGroupImageRaw(owner, groupId, channelId);
      expect(matched.status).toBe(422);
      await expect(matched.json()).resolves.toEqual({ error: "IMAGE_REJECTED" });
      const failed = await uploadGroupImageRaw(owner, groupId, channelId);
      expect(failed.status).toBe(503);
      await expect(failed.json()).resolves.toEqual({ error: "CSAM_SCAN_UNAVAILABLE" });
      expect(scanCalls).toBe(2);

      Object.assign(runtime, { CSAM_SCANNER_URL: undefined, SIGLA_ENV: "production" });
      const unconfigured = await uploadGroupImageRaw(owner, groupId, channelId);
      expect(unconfigured.status).toBe(503);
      await expect(unconfigured.json()).resolves.toEqual({ error: "CSAM_SCAN_UNAVAILABLE" });
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe("签名读路径", () => {
  it(
    "签名过期、篡改签名 / 位置 / 引用都回 403",
    async () => {
      const { owner, groupId, channelId, ownerConn } = await groupWithMember();
      const first = await uploadGroupImage(owner, groupId, channelId);
      const second = await uploadGroupImage(owner, groupId, channelId);
      const message = await sendImage(ownerConn, channelId, [first.token, second.token]);
      const url = message.attachments[0]!.url!;
      const parsed = new URL(url, "http://local");
      const tamperedSig = new URL(parsed);
      const signature = tamperedSig.searchParams.get("s")!;
      tamperedSig.searchParams.set("s", (signature[0] === "A" ? "B" : "A") + signature.slice(1));
      const tamperedExpiry = new URL(parsed);
      tamperedExpiry.searchParams.set(
        "e",
        String(Number(parsed.searchParams.get("e")) + 3_600_000),
      );
      // 换位置：拿 0 号的签名去读 1 号。
      const otherPosition = new URL(parsed);
      otherPosition.pathname = parsed.pathname.replace(/\/0$/, "/1");
      // 换引用：拿 0 号的签名去读 1 号的对象。
      const otherRef = new URL(parsed);
      otherRef.searchParams.set(
        "r",
        new URL(message.attachments[1]!.url!, "http://local").searchParams.get("r")!,
      );
      for (const bad of [tamperedSig, tamperedExpiry, otherPosition, otherRef]) {
        const response = await readGroupMedia(bad.pathname + bad.search);
        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toEqual({ error: "MEDIA_URL_INVALID" });
      }

      expect((await readGroupMedia(url)).status).toBe(200);
      const advanced = 3 * 3_600_000;
      clock.advance(advanced);
      try {
        const expired = await readGroupMedia(url);
        expect(expired.status).toBe(403);
      } finally {
        clock.advance(-advanced);
      }
    },
    TIMEOUT_MS,
  );
});

describe("私密群、staff 频道与审核状态", () => {
  it(
    "私密群不下发签名 URL：成员会话读得到（private 缓存），非成员读图 404",
    async () => {
      const { owner, member, groupId, channelId, ownerConn } = await groupWithMember();
      await execGroupSql(groupId, "UPDATE group_profile SET visibility = 'private'");
      const { token } = await uploadGroupImage(owner, groupId, channelId);
      const message = await sendImage(ownerConn, channelId, [token]);
      expect(message.attachments[0]!.url).toBeNull();
      const path = groupMediaSessionPath(groupId, message.id);

      const allowed = await readGroupMedia(path, member.token);
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("Cache-Control")).toBe("private, max-age=3600");
      expect(await bytesOf(allowed)).toEqual(TINY_PNG);

      const stranger = await groupUser();
      expect((await readGroupMedia(path, stranger.token)).status).toBe(404);
      expect((await readGroupMedia(path)).status).toBe(401);
    },
    TIMEOUT_MS,
  );

  it(
    "staff 频道不签；普通成员读不到 staff 频道的图",
    async () => {
      const { owner, member, groupId } = await groupWithMember();
      const staffChannel = "ch_01JZ0000000000000000000088";
      await execGroupSql(
        groupId,
        `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at)
         VALUES (?, 'staff', 'staff', 'staff', 0, 2, ?)`,
        staffChannel,
        new Date().toISOString(),
      );
      const ownerStaff = await connectGroup(owner, groupId, { watch: staffChannel });
      const { token } = await uploadGroupImage(owner, groupId, staffChannel);
      const message = await sendImage(ownerStaff, staffChannel, [token]);
      expect(message.attachments[0]!.url).toBeNull();
      const path = groupMediaSessionPath(groupId, message.id);
      expect((await readGroupMedia(path, owner.token)).status).toBe(200);
      expect((await readGroupMedia(path, member.token)).status).toBe(404);
    },
    TIMEOUT_MS,
  );

  it(
    "held / removed 消息的视图不带附件 URL，会话读也 404",
    async () => {
      const { owner, member, groupId, channelId, ownerConn } = await groupWithMember();
      for (const moderation of ["held", "removed"] as const) {
        const { token } = await uploadGroupImage(owner, groupId, channelId);
        const message = await sendImage(ownerConn, channelId, [token]);
        expect(message.attachments[0]!.url).not.toBeNull();
        await execGroupSql(
          groupId,
          "UPDATE group_messages SET moderation = ? WHERE message_id = ?",
          moderation,
          message.id,
        );
        const page = await historyPage(member, groupId, channelId);
        const view = page.messages.find((candidate) => candidate.id === message.id)!;
        expect(view.attachments.map((attachment) => attachment.url)).toEqual([null]);
        expect(
          (await readGroupMedia(groupMediaSessionPath(groupId, message.id), member.token)).status,
        ).toBe(404);
      }
    },
    TIMEOUT_MS,
  );
});

describe("对象回收", () => {
  it(
    "作者删消息后附件随之消失，alarm 删掉 R2 对象",
    async () => {
      const { owner, groupId, channelId, ownerConn } = await groupWithMember();
      const { token } = await uploadGroupImage(owner, groupId, channelId);
      const message = await sendImage(ownerConn, channelId, [token]);
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toHaveLength(1);
      const unsent = await groupAction(ownerConn.socket, "unsend", {
        channelId,
        seq: message.seq,
      });
      expect(unsent).toMatchObject({ ok: true });
      expect((unsent.result as { message: GroupMessageView }).message.attachments).toEqual([]);
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(groupId));
      await vi.waitFor(
        async () => expect(await groupObjectKeys(`group-media/${groupId}/`)).toEqual([]),
        SETTLE_WAIT,
      );
      expect(
        (await readGroupMedia(groupMediaSessionPath(groupId, message.id), owner.token)).status,
      ).toBe(404);
    },
    TIMEOUT_MS,
  );

  it(
    "过期未用的上传票据由 alarm 回收：票据失效、对象删除；已发出的图不受影响",
    async () => {
      const { owner, groupId, channelId, ownerConn } = await groupWithMember();
      const kept = await uploadGroupImage(owner, groupId, channelId);
      await sendImage(ownerConn, channelId, [kept.token]);
      const orphan = await uploadGroupImage(owner, groupId, channelId);
      expect(await groupObjectKeys(`group-media/${groupId}/`)).toHaveLength(2);
      await execGroupSql(
        groupId,
        "UPDATE group_media_uploads SET expires_at = '1970-01-01T00:00:00.000Z' WHERE token = ?",
        orphan.token,
      );
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(groupId));
      await vi.waitFor(
        async () => expect(await groupObjectKeys(`group-media/${groupId}/`)).toHaveLength(1),
        SETTLE_WAIT,
      );
      expect(await sendGroupImages(ownerConn.socket, channelId, [orphan.token])).toMatchObject({
        ok: false,
        error: "INVALID_ATTACHMENT",
      });
    },
    TIMEOUT_MS,
  );
});

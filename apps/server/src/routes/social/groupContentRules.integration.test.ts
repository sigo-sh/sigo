/**
 * 群内容与防突袭规则（ADR-0282 §2 R6–R10 + Raid Mode，SIGLA-2303）在真 workerd 里的端到端：
 * 服务端抽取链接 entity、地址拦截、提及上限、屏蔽词（平台 / 群）、编辑也过规则、群白名单只追加、防突袭。
 * 只从用户可观察面断言：分片 RPC 的拒绝码、消息上的 `links` entity、群历史、staff 频道的系统提示与审核设置接口。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { GroupMessageView, GroupModerationSettingsView } from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectGroup,
  createGroup,
  groupAction,
  groupUser,
  groupView,
  historyPage,
  joinGroup,
  relaxGroupRules,
  resetGroups,
  resetSocial,
  sendGroupText,
  setGroupMemberRole,
  setGroupModeration,
  social,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

function moderation(
  user: DmUser,
  groupId: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
) {
  return social(`/groups/${groupId}/moderation${path}`, method, body, user.token);
}

async function connectedPair(a: DmUser, b: DmUser) {
  const { groupId, defaultChannelId } = await createGroup(a);
  await joinGroup(b, groupId);
  await relaxGroupRules(groupId);
  const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
  const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
  return { groupId, channelId: defaultChannelId, sa: sa.socket, sb: sb.socket };
}

describe("R7 链接 entity 与白名单", () => {
  it(
    "服务端抽取 entity（起止 + 规范化 URL），正文里像域名的文本不可点；白名单外拒、新成员档连白名单也拒",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);

      const sent = await sendGroupText(sb, channelId, "app https://App.Hyperliquid.xyz/trade/BTC.");
      expect(sent.ok).toBe(true);
      const message = (sent.result as { message: GroupMessageView }).message;
      expect(message.links).toEqual([
        { start: 4, end: 41, href: "https://app.hyperliquid.xyz/trade/BTC" },
      ]);

      expect(
        await sendGroupText(sb, channelId, "evil.com and evil[.]com are plain text"),
      ).toMatchObject({
        ok: true,
      });
      expect(await sendGroupText(sb, channelId, "try http://evil.com/x")).toMatchObject({
        ok: false,
        error: "LINK_NOT_ALLOWED",
      });

      // 新成员档：连白名单链接也不能发（关掉冷静期只留链接规则）。
      const fresh = await groupUser({ traded: false, established: false });
      await joinGroup(fresh, groupId);
      const sFresh = await connectGroup(fresh, groupId, { watch: channelId });
      expect(
        await sendGroupText(sFresh.socket, channelId, "https://hyperliquid.xyz/x"),
      ).toMatchObject({ ok: false, error: "LINK_NOT_ALLOWED" });
      sFresh.socket.close();

      // 历史里同样带 entity。
      const page = await historyPage(owner, groupId, channelId);
      expect(page.messages.find((item) => item.id === message.id)?.links).toEqual(message.links);
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R8 地址拦截", () => {
  it(
    "EVM / BTC / Solana 地址拒；白名单链接里的交易哈希不误判私钥",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { channelId, sb } = await connectedPair(owner, member);

      expect(
        await sendGroupText(sb, channelId, "pay 0x52908400098527886E0F7030069857D2E4169EE7"),
      ).toMatchObject({ ok: false, error: "ADDRESS_NOT_ALLOWED" });
      expect(
        await sendGroupText(sb, channelId, "1BoatSLRHtKNngkdXEeobR76b53LETtpyT"),
      ).toMatchObject({
        ok: false,
        error: "ADDRESS_NOT_ALLOWED",
      });
      expect(
        await sendGroupText(sb, channelId, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      ).toMatchObject({ ok: false, error: "ADDRESS_NOT_ALLOWED" });
      // 交易哈希在链接里：不算地址，也不算私钥（密钥扫描在链接 entity 之外）。
      expect(
        await sendGroupText(sb, channelId, `tx https://etherscan.io/tx/0x${"a".repeat(64)}`),
      ).toMatchObject({ ok: true });
      // 裸的 64 hex 私钥照旧拦。
      expect(await sendGroupText(sb, channelId, `0x${"a".repeat(64)}`)).toMatchObject({
        ok: false,
        error: "SECRET_DETECTED",
      });
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R9 提及上限", () => {
  it(
    "普通档 5 个、新成员 1 个；@全体 只有 admin 及以上",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      // 让提及的区间在形状上合法：正文里真的写 @u0 … @u5。
      const body = ["@u0", "@u1", "@u2", "@u3", "@u4", "@u5"].join(" ");
      const mentions = Array.from({ length: 6 }, (_, index) => ({
        kind: "user" as const,
        start: index * 4,
        end: index * 4 + 3,
        userId: `user-${index}`,
      }));
      expect(
        await sendGroupText(sb, channelId, body, clientUlid(), undefined, mentions),
      ).toMatchObject({ ok: false, error: "TOO_MANY_MENTIONS" });
      expect(
        await sendGroupText(sb, channelId, body, clientUlid(), undefined, mentions.slice(0, 5)),
      ).toMatchObject({ ok: true });
      expect(
        await sendGroupText(sb, channelId, "@all hello", clientUlid(), undefined, [
          { kind: "all", start: 0, end: 4 },
        ]),
      ).toMatchObject({ ok: false, error: "MENTION_ALL_FORBIDDEN" });

      const fresh = await groupUser({ traded: false, established: false });
      await joinGroup(fresh, groupId);
      await setGroupModeration(groupId, {
        joinCooldownSeconds: 0,
        newMemberRateLimitMessages: 100,
      });
      const sFresh = await connectGroup(fresh, groupId, { watch: channelId });
      expect(
        await sendGroupText(
          sFresh.socket,
          channelId,
          "@u0 @u1",
          clientUlid(),
          undefined,
          mentions.slice(0, 2),
        ),
      ).toMatchObject({ ok: false, error: "TOO_MANY_MENTIONS" });
      sFresh.socket.close();
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("R10 屏蔽词", () => {
  it(
    "群词表命中拒；admin 只豁免群词表，平台词表对所有人拦",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sa, sb } = await connectedPair(owner, member);

      const updated = await moderation(owner, groupId, "PUT", "/blocked-terms", {
        terms: ["badword", "scam*link"],
      });
      expect(updated.status).toBe(200);
      expect((await updated.json<GroupModerationSettingsView>()).blockedTerms).toEqual([
        "badword",
        "scam*link",
      ]);

      expect(await sendGroupText(sb, channelId, "you are a BADWORD")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      expect(await sendGroupText(sb, channelId, "click scam-then-link")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      // owner = admin：群词表豁免。
      expect(await sendGroupText(sa, channelId, "badword")).toMatchObject({ ok: true });
      // 平台词表不豁免。
      expect(await sendGroupText(sa, channelId, "send your seed phrase")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      // 同形字 / 数字形似同样命中。
      expect(await sendGroupText(sb, channelId, "s33d phrase")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      sb.close();
      sa.close();
    },
    TIMEOUT_MS,
  );
});

describe("编辑也过内容规则", () => {
  it(
    "先发无害正文再改成白名单外链接 → 拒，正文保持原样",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { channelId, sb } = await connectedPair(owner, member);
      const sent = await sendGroupText(sb, channelId, "hello there");
      expect(sent.ok).toBe(true);
      const seq = (sent.result as { message: GroupMessageView }).message.seq;
      expect(
        await groupAction(sb, "edit", { channelId, seq, body: "now http://evil.com/x" }),
      ).toMatchObject({ ok: false, error: "LINK_NOT_ALLOWED" });
      expect(
        await groupAction(sb, "edit", { channelId, seq, body: "now https://hyperliquid.xyz/x" }),
      ).toMatchObject({ ok: true });
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("群白名单只能追加，不能放行平台黑名单", () => {
  it(
    "追加短链被拒；合法域名追加后放行；直接写进表也不会放行黑名单域名",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);

      const blocked = await moderation(owner, groupId, "POST", "/link-hosts", { host: "bit.ly" });
      expect(blocked.status).toBe(400);
      expect(await blocked.json()).toEqual({ error: "PLATFORM_BLOCKED_HOST" });

      const appended = await moderation(owner, groupId, "POST", "/link-hosts", {
        host: "docs.example.com",
      });
      expect(appended.status).toBe(200);
      expect((await appended.json<GroupModerationSettingsView>()).linkHosts).toEqual([
        "docs.example.com",
      ]);
      expect(await sendGroupText(sb, channelId, "docs https://docs.example.com/a")).toMatchObject({
        ok: true,
      });
      // 子域 / 同域都放行。
      expect(await sendGroupText(sb, channelId, "https://example.com/b")).toMatchObject({
        ok: false,
        error: "LINK_NOT_ALLOWED",
      });
      expect(await sendGroupText(sb, channelId, "https://api.docs.example.com/c")).toMatchObject({
        ok: true,
      });

      // 防御：就算短链被直接写进群白名单表，判定也恒拒。
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec(
          "INSERT INTO group_link_hosts (host, created_at) VALUES ('bit.ly', ?)",
          new Date(clock.now()).toISOString(),
        );
      });
      expect(await sendGroupText(sb, channelId, "https://bit.ly/x")).toMatchObject({
        ok: false,
        error: "LINK_NOT_ALLOWED",
      });
      // 非 admin 不能写。
      expect(
        (await moderation(member, groupId, "POST", "/link-hosts", { host: "ok.example" })).status,
      ).toBe(403);
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("群白名单上限与移除（SIGLA-2329）", () => {
  it(
    "满 100 条再加拒 TOO_MANY_HOSTS；移除一条后能再加；移除后该域名不再放行；非 admin 不能移除",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        for (let i = 0; i < 100; i += 1)
          state.storage.sql.exec(
            "INSERT INTO group_link_hosts (host, created_at) VALUES (?, ?)",
            `h${i}.example.com`,
            new Date(clock.now()).toISOString(),
          );
      });
      const full = await moderation(owner, groupId, "POST", "/link-hosts", {
        host: "new.example.com",
      });
      expect(full.status).toBe(400);
      expect(await full.json()).toEqual({ error: "TOO_MANY_HOSTS" });

      expect(await sendGroupText(sb, channelId, "see https://h0.example.com/x")).toMatchObject({
        ok: true,
      });
      expect(
        (await moderation(member, groupId, "DELETE", "/link-hosts/h0.example.com")).status,
      ).toBe(403);
      const removed = await moderation(owner, groupId, "DELETE", "/link-hosts/h0.example.com");
      expect(removed.status).toBe(200);
      const settings = await removed.json<GroupModerationSettingsView>();
      expect(settings.linkHosts).toHaveLength(99);
      expect(settings.linkHosts).not.toContain("h0.example.com");
      expect(await sendGroupText(sb, channelId, "again https://h0.example.com/y")).toMatchObject({
        ok: false,
        error: "LINK_NOT_ALLOWED",
      });
      // 幂等：再删一次照常回快照。
      expect(
        (await moderation(owner, groupId, "DELETE", "/link-hosts/h0.example.com")).status,
      ).toBe(200);
      expect(
        (await moderation(owner, groupId, "POST", "/link-hosts", { host: "new.example.com" }))
          .status,
      ).toBe(200);
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("群屏蔽词整词匹配（SIGLA-2329）", () => {
  it(
    "不带 * 的词只拦整词；带 * 的部分匹配",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sb } = await connectedPair(owner, member);
      expect(
        (await moderation(owner, groupId, "PUT", "/blocked-terms", { terms: ["pump", "rug*"] }))
          .status,
      ).toBe(200);
      expect(await sendGroupText(sb, channelId, "pumping season")).toMatchObject({ ok: true });
      expect(await sendGroupText(sb, channelId, "time to pump")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      expect(await sendGroupText(sb, channelId, "classic rugpull")).toMatchObject({
        ok: false,
        error: "BLOCKED_TERM",
      });
      expect(await sendGroupText(sb, channelId, "nice drugstore")).toMatchObject({ ok: true });
      sb.close();
    },
    TIMEOUT_MS,
  );
});

describe("防突袭（Raid Mode）", () => {
  it(
    "moderator 手动开：开启后加入的成员不能发言，之前加入的照常",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, channelId, sa, sb } = await connectedPair(owner, member);
      await setGroupMemberRole(groupId, member.userId, "moderator");
      // 让 moderator 在防突袭之前就在群里：先发一条确认正常。
      expect(await sendGroupText(sb, channelId, "before raid")).toMatchObject({ ok: true });

      // 时钟前进一秒：开启防突袭之后加入的人受限，之前的成员不受限（同一秒加入会被算作「开启期间」）。
      clock.advance(1000);
      const started = await moderation(member, groupId, "POST", "/raid", { active: true });
      expect(started.status).toBe(200);
      expect((await started.json<GroupModerationSettingsView>()).raidModeUntil).not.toBeNull();
      // 群视图给 staff 下发防突袭现状（SIGLA-2331）：手动开没有自动速率快照；普通成员看不到。
      expect((await groupView(member, groupId)).raid).toMatchObject({ auto: null });
      expect((await groupView(owner, groupId)).raid?.until).toEqual(expect.any(String));

      const fresh = await groupUser();
      expect((await joinGroup(fresh, groupId)).status).toBe(200);
      await setGroupModeration(groupId, { joinCooldownSeconds: 0 });
      const sFresh = await connectGroup(fresh, groupId, { watch: channelId });
      expect(await sendGroupText(sFresh.socket, channelId, "let me in")).toMatchObject({
        ok: false,
        error: "RAID_MODE",
      });
      // 老成员照常；staff 也一样受限的是「开启后加入」这件事，而不是角色。
      expect(await sendGroupText(sb, channelId, "after raid")).toMatchObject({ ok: true });
      expect(await sendGroupText(sa, channelId, "owner still here")).toMatchObject({ ok: true });

      const stopped = await moderation(member, groupId, "POST", "/raid", { active: false });
      expect(stopped.status).toBe(200);
      expect((await stopped.json<GroupModerationSettingsView>()).raidModeUntil).toBeNull();
      expect((await groupView(member, groupId)).raid).toBeNull();
      expect(await sendGroupText(sFresh.socket, channelId, "now allowed")).toMatchObject({
        ok: true,
      });
      sFresh.socket.close();
      sb.close();
      sa.close();
    },
    TIMEOUT_MS,
  );

  it(
    "加入速率越阈值自动开，并在 staff 频道留系统提示",
    async () => {
      const owner = await groupUser();
      const { groupId, defaultChannelId } = await createRoot(owner);
      const staffChannelId = "ch_01KS1G1ASTAFF0000000000000";
      const now = clock.now();
      // 99 个「刚加入的人」+ 一个 staff 频道：第 100 个真实加入会触发自动开。
      await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
        state.storage.sql.exec(
          `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at)
           VALUES (?, 'staff', 'staff', 'staff', 0, 1, ?)`,
          staffChannelId,
          new Date(now).toISOString(),
        );
        for (let index = 0; index < 99; index += 1)
          state.storage.sql.exec(
            "INSERT INTO group_members (user_id, role, joined_at) VALUES (?, 'member', ?)",
            `seed-${index}`,
            new Date(now).toISOString(),
          );
      });

      const fresh = await groupUser();
      expect((await joinGroup(fresh, groupId)).status).toBe(200);

      const settings = await moderation(owner, groupId, "GET", "");
      expect(settings.status).toBe(200);
      expect((await settings.json<GroupModerationSettingsView>()).raidModeUntil).not.toBeNull();
      // 自动开启那一刻的加入速率快照随群视图下发给 staff（横幅「N 人加入，约常速 X 倍」，SIGLA-2331）；新成员看不到。
      expect((await groupView(owner, groupId)).raid?.auto).toEqual({
        joinsLastMinute: 101,
        joinsPriorHour: 0,
      });
      expect((await groupView(fresh, groupId)).raid).toBeNull();

      // staff 频道出现系统的防突袭提示（owner 是 admin 之外的 owner：能读 staff）。
      const page = await historyPage(owner, groupId, staffChannelId);
      const notice = page.messages.find((message) => message.systemKind === "raid");
      expect(notice).toBeDefined();
      expect(notice?.kind).toBe("system");

      // 自动开启之后加入的人不能发言（老成员 owner 照常）。
      const sb = await connectGroup(fresh, groupId, { watch: defaultChannelId });
      expect(await sendGroupText(sb.socket, defaultChannelId, "hi")).toMatchObject({
        ok: false,
        error: "RAID_MODE",
      });
      sb.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("币种标签 entity（SIG-251）", () => {
  it(
    "合法 cashtag 落库并原样下发；区间 / 符号不合语法拒收",
    async () => {
      const owner = await groupUser();
      const { channelId, sb } = await connectedPair(owner, await groupUser());
      const body = "watch $BTC and $PURR/USDC";
      const sent = await sendGroupText(sb, channelId, body, clientUlid(), undefined, undefined, [
        { kind: "cashtag", start: 6, end: 10, symbol: "BTC" },
        { kind: "cashtag", start: 15, end: 25, symbol: "PURR/USDC" },
      ]);
      expect(sent).toMatchObject({ ok: true });
      expect((sent as { result: { message: GroupMessageView } }).result.message.cashtags).toEqual([
        { kind: "cashtag", start: 6, end: 10, symbol: "BTC" },
        { kind: "cashtag", start: 15, end: 25, symbol: "PURR/USDC" },
      ]);

      // 符号与正文不一致 → 形状不对，整条拒收。
      expect(
        await sendGroupText(sb, channelId, body, clientUlid(), undefined, undefined, [
          { kind: "cashtag", start: 6, end: 10, symbol: "ETH" },
        ]),
      ).toMatchObject({ ok: false, error: "BAD_REQUEST" });
      sb.close();
    },
    TIMEOUT_MS,
  );
});

/** 建群但不加入第二个用户，也不放宽规则（自动突袭用例自己控制节奏）。 */
async function createRoot(user: DmUser) {
  return createGroup(user);
}

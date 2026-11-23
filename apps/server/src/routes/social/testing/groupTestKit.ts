/**
 * 群聊的测试摆设（SIGLA-2289，照 `dmTestKit` 的形状）：打整个 Worker 入口，真实 users 会话，经 HTTP 建群 / 加入 /
 * 退出 / 领票 / 补拉历史，经分片 WS 收发，只看用户可观察到的响应与帧。用户与 WS 底座复用私信摆设。
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, vi } from "vitest";

import {
  GROUP_BATCH_FRAME,
  GROUP_HELLO_FRAME,
  GROUP_MESSAGE_CHANGE_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_PINS_FRAME,
  GROUP_RPC_FRAME,
  GROUP_RPC_RESULT_FRAME,
  GROUP_TICKET_WS_PROTOCOL,
} from "@sigla/social/contract";
import {
  clearAutoGroupTemplateCache,
  clearGroupConfigCache,
  createGroupFanoutRoster,
  groupMediaPath,
  type GroupBatchFrame,
  type GroupCashtagEntity,
  type GroupConnectResponse,
  type GroupCreateResponse,
  type GroupHelloFrame,
  type GroupMentionEntity,
  type GroupMessageChangeFrame,
  type GroupMessagePage,
  type GroupModerationConfig,
  type GroupPinsFrame,
  type GroupPinView,
  type GroupView,
} from "@sigla/social/server";

import { app, runtime, SETTLE_WAIT } from "../../users/testing/pairingTestKit";
import { groupFanoutName } from "../socialSocket";
import {
  clientUlid,
  dmUser,
  markTraded,
  social,
  TestSocket,
  TINY_PNG,
  type DmUser,
} from "./dmTestKit";

export { clientUlid, resetSocial, social, TINY_PNG } from "./dmTestKit";
export type { DmUser } from "./dmTestKit";

/**
 * 群用例的默认用户：**有过成交的可信成员**（ADR-0282 §3）。SIGLA-2302 起「新成员档」受入群冷静期、
 * 更低令牌桶与不能发图的约束；专测这些规则的用例传 `{ traded: false }` 或 `{ established: false }`。
 */
export async function groupUser(
  options: Parameters<typeof dmUser>[0] & { readonly traded?: boolean } = {},
): Promise<DmUser> {
  const { traded = true, ...rest } = options;
  const user = await dmUser({ established: true, ...rest });
  if (traded) markTraded(user);
  return user;
}

/** 群投影表与自动群登记也清掉（`resetSocial` 只管私信与设置）；模板只留迁移播种的 v1。 */
export async function resetGroups(): Promise<void> {
  await env.SOCIAL_DB.batch([
    ...[
      "group_directory",
      "group_memberships",
      "auto_groups",
      "group_market_bindings",
      "group_tombstones",
    ].map((table) => env.SOCIAL_DB.prepare(`DELETE FROM ${table}`)),
    env.SOCIAL_DB.prepare("DELETE FROM auto_group_templates WHERE version > 1"),
    env.SOCIAL_DB.prepare("DELETE FROM platform_blocked_term_sets WHERE version > 1"),
    env.SOCIAL_DB.prepare("DELETE FROM platform_link_allowlist_versions WHERE version > 1"),
    env.SOCIAL_DB.prepare("DELETE FROM group_config_audit"),
  ]);
  // 版本号会在用例之间复用：模块级缓存必须一起清（否则读到上一个用例的解析结果 / 平台配置）。
  clearAutoGroupTemplateCache();
  clearGroupConfigCache();
}

export async function createGroup(
  user: DmUser,
  name = "Alpha traders",
  options: { readonly visibility?: "public" | "private"; readonly approvalRequired?: boolean } = {},
) {
  const response = await social("/groups", "POST", { name, ...options }, user.token);
  expect(response.status).toBe(201);
  return response.json<GroupCreateResponse>();
}

/** 建私密群（SIGLA-2307）：只经邀请链接进；`approvalRequired` = 链接生成入群申请。 */
export function createPrivateGroup(
  user: DmUser,
  options: { readonly approvalRequired?: boolean; readonly name?: string } = {},
) {
  return createGroup(user, options.name ?? "Private traders", {
    visibility: "private",
    ...(options.approvalRequired === undefined
      ? {}
      : { approvalRequired: options.approvalRequired }),
  });
}

/** 建一条邀请链接（admin 及以上）：默认 7 天、不限次数。 */
export async function createInviteLink(
  user: DmUser,
  groupId: string,
  input: { readonly ttl?: string; readonly maxUses?: number | null } = {},
) {
  const response = await social(
    `/groups/${groupId}/invite-links`,
    "POST",
    { ttl: input.ttl ?? "7d", maxUses: input.maxUses ?? null },
    user.token,
  );
  expect(response.status).toBe(201);
  return response.json<{
    token: string;
    expiresAt: string | null;
    maxUses: number | null;
    uses: number;
    revokedAt: string | null;
    active: boolean;
  }>();
}

export function joinByInvite(user: DmUser, token: string) {
  return social(`/groups/invite-links/${token}/join`, "POST", undefined, user.token);
}

/** 邀请链接落地页预览（非成员可读）。 */
export async function invitePreview(token: string) {
  const response = await social(`/groups/invite-links/${token}`, "GET");
  return response;
}

export function inviteMember(user: DmUser, groupId: string, inviteeId: string) {
  return social(`/groups/${groupId}/invitations`, "POST", { userId: inviteeId }, user.token);
}

export function respondInvitation(
  user: DmUser,
  groupId: string,
  invitationId: string,
  accept: boolean,
) {
  return social(`/groups/${groupId}/invitations/${invitationId}`, "POST", { accept }, user.token);
}

export async function joinRequests(user: DmUser, groupId: string) {
  const response = await social(`/groups/${groupId}/join-requests`, "GET", undefined, user.token);
  expect(response.status).toBe(200);
  return response.json<readonly { requestId: string; userId: string }[]>();
}

export function decideJoinRequest(
  user: DmUser,
  groupId: string,
  requestId: string,
  action: "approve" | "reject",
) {
  return social(`/groups/${groupId}/join-requests/${requestId}`, "POST", { action }, user.token);
}

/** 把群 DO 的摘要队列拨到到期并跑一次闹钟（SIGLA-2307 的 60 秒窗口断言）。 */
export async function runGroupDigest(groupId: string): Promise<void> {
  const stub = env.SOCIAL_GROUP.getByName(groupId);
  await runInDurableObject(stub, async (instance, state) => {
    state.storage.sql.exec("UPDATE group_digest_queue SET next_attempt_at = 0");
    // 摘要队列没有可拨的时钟：直接把到期时刻拨到过去，再跑一次真实 alarm 处理器。
    await (instance as unknown as { alarm(): Promise<void> }).alarm();
  });
}

/** 群 DO 内待发摘要的条数 / 合并条数（测试读，不外露）。 */
export async function pendingGroupDigests(groupId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) =>
    state.storage.sql
      .exec<{ user_id: string; message_count: number; attempts: number; next_attempt_at: number }>(
        "SELECT user_id, message_count, attempts, next_attempt_at FROM group_digest_queue ORDER BY user_id",
      )
      .toArray()
      .map((row) => ({
        userId: row.user_id,
        count: row.message_count,
        attempts: row.attempts,
        nextAttemptAt: row.next_attempt_at,
      })),
  );
}

export function joinGroup(user: DmUser, groupId: string) {
  return social(`/groups/${groupId}/join`, "POST", undefined, user.token);
}

export function leaveGroup(user: DmUser, groupId: string) {
  return social(`/groups/${groupId}/leave`, "POST", undefined, user.token);
}

export async function groupView(user: DmUser, groupId: string): Promise<GroupView> {
  const response = await social(`/groups/${groupId}`, "GET", undefined, user.token);
  expect(response.status).toBe(200);
  return response.json<GroupView>();
}

export async function claimTicket(user: DmUser, groupId: string): Promise<GroupConnectResponse> {
  const response = await social(`/groups/${groupId}/connect`, "POST", undefined, user.token);
  expect(response.status).toBe(200);
  return response.json<GroupConnectResponse>();
}

/** 匿名访客领票（SIGLA-2297）：不带会话，按 IP 限流。 */
export function claimGuestTicket(groupId: string) {
  return social(`/groups/${groupId}/connect`, "POST");
}

export function groupSocketRequest(groupId: string, ticket: string) {
  return social(`/groups/${groupId}/socket`, "GET", undefined, undefined, {
    Upgrade: "websocket",
    "Sec-WebSocket-Protocol": `${GROUP_TICKET_WS_PROTOCOL}, ${ticket}`,
  });
}

/**
 * 领票 → 连分片 → 等 hello 帧（不带任何消息）。给了 `watch` 就声明正在看的频道并等确认
 *（没声明的连接只收 head，不收全文）。
 */
export async function connectGroup(
  user: DmUser,
  groupId: string,
  options: { readonly watch?: string } = {},
) {
  const { ticket, shard } = await claimTicket(user, groupId);
  const response = await groupSocketRequest(groupId, ticket);
  expect(response.status).toBe(101);
  const raw = response.webSocket;
  if (!raw) throw new Error("no websocket");
  const socket = new TestSocket(raw);
  const hello = await socket.next<GroupHelloFrame & Record<string, unknown>>(
    (frame) => frame.type === GROUP_HELLO_FRAME,
  );
  if (options.watch !== undefined) await watchChannel(socket, options.watch);
  return { socket, hello, shard };
}

/** 匿名访客：领票 → 连分片 → 等 hello 帧（不带任何消息）。 */
export async function connectGuest(groupId: string, options: { readonly watch?: string } = {}) {
  const response = await claimGuestTicket(groupId);
  expect(response.status).toBe(200);
  const { ticket, shard, mode } = await response.json<GroupConnectResponse>();
  if (mode !== "live") return { socket: null, hello: null, shard, mode };
  const upgrade = await groupSocketRequest(groupId, ticket);
  expect(upgrade.status).toBe(101);
  const raw = upgrade.webSocket;
  if (!raw) throw new Error("no websocket");
  const socket = new TestSocket(raw);
  const hello = await socket.next<GroupHelloFrame & Record<string, unknown>>(
    (frame) => frame.type === GROUP_HELLO_FRAME,
  );
  if (options.watch !== undefined) await watchChannel(socket, options.watch);
  return { socket, hello, shard, mode };
}

/** 切换正在看的频道，等分片确认。 */
export async function watchChannel(socket: TestSocket, channelId: string) {
  const result = await socket.request(GROUP_RPC_FRAME, GROUP_RPC_RESULT_FRAME, "watch", {
    channelId,
  });
  expect(result).toMatchObject({ ok: true, result: { watching: channelId } });
}

/** 把群 DO 的分片容量压小（默认 1,000），让少量连接就分到多个分片。须在领票前调用。 */
export async function setFanoutCapacity(groupId: string, capacity: number): Promise<void> {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (instance) => {
    (instance as unknown as { fanoutRoster: unknown }).fanoutRoster = createGroupFanoutRoster({
      capacity,
    });
  });
}

/**
 * 把群的审核配置改成测试想要的档（SIGLA-2302）：只覆盖传进来的项，其余保留。
 * 与规则无关的用例在 `createGroup` 之后调 `relaxGroupRules`，免得限速 / 冷静期 / 慢速干扰断言。
 */
export async function setGroupModeration(
  groupId: string,
  config: Partial<GroupModerationConfig>,
): Promise<void> {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    const [row] = state.storage.sql
      .exec<{
        moderation_json: string | null;
        template_kind: string | null;
        template_overrides_json: string | null;
      }>(
        "SELECT moderation_json, template_kind, template_overrides_json FROM group_profile WHERE id = 1",
      )
      .toArray();
    const parse = (json: string | null | undefined): Record<string, unknown> => {
      if (json == null) return {};
      try {
        return JSON.parse(json) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    // 自动群按引用读模板 + 单群覆盖（SIGLA-2346）：测试调阈值走单群覆盖；自建群 / 官方群改群资料里的配置。
    if (row?.template_kind != null) {
      const overrides = parse(row.template_overrides_json);
      const moderation = (overrides["moderation"] ?? {}) as Record<string, unknown>;
      state.storage.sql.exec(
        "UPDATE group_profile SET template_overrides_json = ? WHERE id = 1",
        JSON.stringify({ ...overrides, moderation: { ...moderation, ...config } }),
      );
      return;
    }
    state.storage.sql.exec(
      "UPDATE group_profile SET moderation_json = ? WHERE id = 1",
      JSON.stringify({ ...parse(row?.moderation_json), ...config }),
    );
  });
}

/** 关掉会干扰「与规则无关」断言的限制：冷静期 / 限速 / 慢速 / 重复；AutoMod 保留默认。 */
export async function relaxGroupRules(groupId: string): Promise<void> {
  await setGroupModeration(groupId, {
    joinCooldownSeconds: 0,
    rateLimitMessages: 10_000,
    newMemberRateLimitMessages: 10_000,
    duplicateWindowSeconds: 0,
  });
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    state.storage.sql.exec("UPDATE group_channels SET slow_mode_seconds = 0");
  });
}

/** 加一个频道（v1 建群只有默认频道；多频道由运营 / 后续票创建，这里直接写群 DO 的表）。 */ export async function addChannel(
  groupId: string,
  channelId: string,
  name = "alpha",
) {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    state.storage.sql.exec(
      `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at)
       VALUES (?, ?, 'members', 'everyone', 0, 1, ?)`,
      channelId,
      name,
      new Date().toISOString(),
    );
  });
}

/** 立即跑一次分片的 5 秒节拍（汇报连接数、下发在线数）。 */
export async function tickShard(groupId: string, shard: number): Promise<void> {
  await runDurableObjectAlarm(env.SOCIAL_GROUP_FANOUT.getByName(groupFanoutName(groupId, shard)));
}

export function sendGroupText(
  socket: TestSocket,
  channelId: string,
  body: string,
  clientMessageId = clientUlid(),
  replyToSeq?: number,
  mentions?: readonly GroupMentionEntity[],
  cashtags?: readonly GroupCashtagEntity[],
) {
  return socket.request(GROUP_RPC_FRAME, GROUP_RPC_RESULT_FRAME, "send", {
    clientMessageId,
    channelId,
    body,
    ...(replyToSeq === undefined ? {} : { replyToSeq }),
    ...(mentions === undefined ? {} : { mentions }),
    ...(cashtags === undefined ? {} : { cashtags }),
  });
}

/** 发一张分享卡片（SIGLA-2295，与私信同一套载荷）。 */
export function sendGroupCard(
  socket: TestSocket,
  channelId: string,
  card: unknown,
  clientMessageId = clientUlid(),
) {
  return socket.request(GROUP_RPC_FRAME, GROUP_RPC_RESULT_FRAME, "send", {
    clientMessageId,
    channelId,
    body: "",
    card,
  });
}

/** 消息动作（编辑 / 删除 / 表情 / 置顶）的统一入口。 */
export function groupAction(
  socket: TestSocket,
  method: "edit" | "unsend" | "react" | "pin" | "unpin",
  params: { readonly channelId: string; readonly seq: number } & Record<string, unknown>,
) {
  return socket.request(GROUP_RPC_FRAME, GROUP_RPC_RESULT_FRAME, method, params);
}

/** 置顶列表（HTTP）。 */
export async function groupPins(
  user: DmUser,
  groupId: string,
  channelId: string,
): Promise<readonly GroupPinView[]> {
  const response = await social(
    `/groups/${groupId}/channels/${channelId}/pins`,
    "GET",
    undefined,
    user.token,
  );
  expect(response.status).toBe(200);
  return (await response.json<{ pins: readonly GroupPinView[] }>()).pins;
}

/** 直接写一条「很久以前」的消息（编辑窗口测试用），返回它的 seq。 */
export async function seedGroupMessage(
  groupId: string,
  channelId: string,
  input: { readonly senderId: string; readonly body: string; readonly createdAt: string },
): Promise<number> {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    const row = state.storage.sql
      .exec<{ last_seq: number }>(
        "UPDATE group_channels SET last_seq = last_seq + 1, last_message_at = ? WHERE channel_id = ? RETURNING last_seq",
        input.createdAt,
        channelId,
      )
      .one();
    state.storage.sql.exec(
      `INSERT INTO group_messages (channel_id, seq, message_id, sender_id, kind, body, created_at)
       VALUES (?, ?, ?, ?, 'text', ?, ?)`,
      channelId,
      row.last_seq,
      clientUlid(),
      input.senderId,
      input.body,
      input.createdAt,
    );
    return row.last_seq;
  });
}

/** 给某个用户一个群角色（绕过 v1 还没有的任免流程，只给权限判定测试用）。 */
export async function setGroupMemberRole(
  groupId: string,
  userId: string,
  role: "owner" | "admin" | "moderator" | "member",
): Promise<void> {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    state.storage.sql.exec(
      `INSERT INTO group_members (user_id, role, joined_at) VALUES (?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET role = excluded.role`,
      userId,
      role,
      new Date().toISOString(),
    );
  });
}

export const isGroupBatch = (frame: { type: string }) => frame.type === GROUP_BATCH_FRAME;
export type GroupBatchFrameShape = GroupBatchFrame & Record<string, unknown>;
export const isGroupChange = (frame: { type: string }) => frame.type === GROUP_MESSAGE_CHANGE_FRAME;
export type GroupChangeFrameShape = GroupMessageChangeFrame & Record<string, unknown>;
export const isGroupPins = (frame: { type: string }) => frame.type === GROUP_PINS_FRAME;
export type GroupPinsFrameShape = GroupPinsFrame & Record<string, unknown>;
export const isGroupOnline = (frame: { type: string }) => frame.type === GROUP_ONLINE_FRAME;

export async function history(
  user: DmUser,
  groupId: string,
  channelId: string,
  query: { before?: number; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.before !== undefined) params.set("before", String(query.before));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  const suffix = params.size === 0 ? "" : `?${params.toString()}`;
  return social(
    `/groups/${groupId}/channels/${channelId}/messages${suffix}`,
    "GET",
    undefined,
    user.token,
  );
}

export async function historyPage(
  user: DmUser,
  groupId: string,
  channelId: string,
  query: { before?: number; limit?: number } = {},
): Promise<GroupMessagePage> {
  const response = await history(user, groupId, channelId, query);
  expect(response.status).toBe(200);
  return response.json<GroupMessagePage>();
}

/**
 * 投递群 DO 的投影 outbox 到 SOCIAL_DB。alarm 挂在「现在」，运行时可能已自己触发、正 await D1 写入：
 * 手动跑一次后，再等到 outbox 清空（= 那次投递也写完了）。
 */
export async function flushGroupProjections(groupId: string): Promise<void> {
  const stub = env.SOCIAL_GROUP.getByName(groupId);
  await runDurableObjectAlarm(stub);
  await vi.waitFor(async () => {
    const pending = await runInDurableObject(stub, (_instance, state) =>
      state.storage.sql
        .exec(
          "SELECT COUNT(*) AS n FROM outbox WHERE topic IN ('group_projection', 'group_mention', 'group_digest')",
        )
        .one(),
    );
    expect(pending["n"]).toBe(0);
  }, SETTLE_WAIT);
}

/** 上传一张群图片（二进制体）：返回原始响应，调用方断言状态。 */
export function uploadGroupImageRaw(
  user: DmUser,
  groupId: string,
  channelId: string,
  bytes: Uint8Array = TINY_PNG,
) {
  return app.request(
    `/api/social/v1/groups/${groupId}/channels/${channelId}/media?width=1&height=1`,
    {
      method: "POST",
      headers: { Authorization: "Bearer " + user.token, "Content-Type": "image/png" },
      body: bytes as unknown as BodyInit,
    },
    runtime,
  );
}

/** 上传一张群图片，断言成功，回票据。 */
export async function uploadGroupImage(
  user: DmUser,
  groupId: string,
  channelId: string,
  bytes: Uint8Array = TINY_PNG,
): Promise<{ token: string; expiresAt: number }> {
  const response = await uploadGroupImageRaw(user, groupId, channelId, bytes);
  expect(response.status).toBe(200);
  return response.json<{ token: string; expiresAt: number }>();
}

/** 发一条带图消息（正文可空）。 */
export function sendGroupImages(
  socket: TestSocket,
  channelId: string,
  tokens: readonly string[],
  body = "",
  clientMessageId = clientUlid(),
) {
  return socket.request(GROUP_RPC_FRAME, GROUP_RPC_RESULT_FRAME, "send", {
    clientMessageId,
    channelId,
    body,
    attachments: tokens.map((token) => ({ token })),
  });
}

/** 按路径读图（签名 URL 原样传；会话读给 token）。 */
export function readGroupMedia(path: string, token?: string) {
  return app.request(
    path,
    token === undefined ? {} : { headers: { Authorization: "Bearer " + token } },
    runtime,
  );
}

/** 会话读路径（不带签名）。 */
export function groupMediaSessionPath(
  groupId: string,
  messageId: string,
  position = 0,
  variant?: "thumb",
) {
  return (
    groupMediaPath(groupId, messageId, position) +
    (variant === undefined ? "" : `?variant=${variant}`)
  );
}

/** 直接改群资料 / 频道 / 消息的状态（v1 还没有对应流程的：私密群 SIGLA-2307、待审 SIGLA-2305）。 */
export async function execGroupSql(groupId: string, query: string, ...bindings: unknown[]) {
  await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    state.storage.sql.exec(query, ...bindings);
  });
}

/** 群桶里某前缀下的对象 key。 */
export async function groupObjectKeys(prefix: string): Promise<string[]> {
  const listed = await env.SOCIAL_GROUP_BUCKET.list({ prefix });
  return listed.objects.map((object) => object.key);
}

/**
 * 把群 DO 的归档时钟拨快 `advanceMs`（热窗口里的消息「变老」），立即跑一次闹钟，等到不再有正在封的段（SIGLA-2296）。
 * 闹钟可能已被运行时自己触发：手动挂到「现在」再跑一次，之后按库里的状态等。
 */
export async function runGroupArchive(groupId: string, advanceMs = 0): Promise<void> {
  const stub = env.SOCIAL_GROUP.getByName(groupId);
  await runInDurableObject(stub, async (instance, state) => {
    (instance as unknown as { clock: () => number }).clock = () => Date.now() + advanceMs;
    await state.storage.setAlarm(Date.now());
  });
  await runDurableObjectAlarm(stub);
  await vi.waitFor(async () => {
    const pending = await runInDurableObject(stub, (_instance, state) =>
      state.storage.sql
        .exec(
          "SELECT COUNT(*) AS n FROM group_archive_segments WHERE state = 'sealing' OR dirty_rev > rewritten_rev",
        )
        .one(),
    );
    expect(pending["n"]).toBe(0);
  }, SETTLE_WAIT);
}

/** 群 DO 里的段索引与热窗口里还剩的序号（按频道）。 */
export async function groupArchiveState(groupId: string, channelId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => ({
    segments: state.storage.sql
      .exec<{ first_seq: number; last_seq: number; state: string; redact_rev: number }>(
        "SELECT first_seq, last_seq, state, redact_rev FROM group_archive_segments WHERE channel_id = ? ORDER BY first_seq",
        channelId,
      )
      .toArray()
      .map((row) => ({
        firstSeq: row.first_seq,
        lastSeq: row.last_seq,
        state: row.state,
        redactRev: row.redact_rev,
      })),
    hotSeqs: state.storage.sql
      .exec<{ seq: number }>(
        "SELECT seq FROM group_messages WHERE channel_id = ? ORDER BY seq",
        channelId,
      )
      .toArray()
      .map((row) => row.seq),
  }));
}

/** 跑完删除 outbox 里所有行（不等旧段对象的宽限期：把到期时刻拨到过去再跑闹钟）。 */
export async function flushGroupObjectDeletes(groupId: string): Promise<void> {
  const stub = env.SOCIAL_GROUP.getByName(groupId);
  await runInDurableObject(stub, async (_instance, state) => {
    state.storage.sql.exec(
      "UPDATE media_delete_outbox SET next_attempt_at = '1970-01-01T00:00:00.000Z'",
    );
    await state.storage.setAlarm(Date.now());
  });
  await runDurableObjectAlarm(stub);
  await vi.waitFor(async () => {
    const pending = await runInDurableObject(stub, (_instance, state) =>
      state.storage.sql.exec("SELECT COUNT(*) AS n FROM media_delete_outbox").one(),
    );
    expect(pending["n"]).toBe(0);
  }, SETTLE_WAIT);
}

/**
 * 私信入口（ADR-0252 §19，SIGLA-2134），挂在 `/api/social/v1`：
 *
 *   GET  /dm/availability?peer=          无副作用：direct / request / denied（决定个人页 Message 按钮）
 *   POST /dm/open { peer }               判定 + 写目录 + 初始化会话 DO 成员；幂等 get-or-create
 *   GET  /dm/:conversationId/socket      会话 WS（`?since=<lastMessageId>.<version>`）：同步帧 + RPC（发送 / 已读 / 翻页）
 *   GET  /inbox/socket                   收件箱 WS（`?rev=`）：会话行快照 + 增量
 *
 * 两条 WS 的凭据同手机待签通道：`Sec-WebSocket-Protocol: sigla.bearer, <token>`，Worker 先验会话再进 DO，
 * DO 只认内部头里的 user_id 并自己核成员。
 */
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  acceptDmTermsEndpoint,
  dmAvailabilityEndpoint,
  dmOpenEndpoint,
  dmTermsEndpoint,
  groupHeadsEndpoint,
  myBlocksEndpoint,
  reportDmMessageEndpoint,
  reportDmUserEndpoint,
  SOCIAL_API_BASE,
  socialSettingsEndpoint,
  updateSocialSettingsEndpoint,
} from "@sigla/social/contract";
import {
  canReadGroupChannel,
  CLIENT_MESSAGE_ID_PATTERN,
  DM_IMAGE_MAX_BYTES,
  DM_IMAGE_THUMB_WIDTH,
  dmImageMimeOf,
  DmModerationError,
  DmRequestGateError,
  DmRequestLimitedError,
  DmTermsRequiredError,
  DmUnavailableError,
  GROUP_HEADS_CACHE_SECONDS,
  isDirectConversationId,
  sniffDmImage,
  SocialSettingsError,
  type DmImageMime,
  type GroupHeadSnapshot,
  type GroupHeadsResponse,
  type GroupHeadView,
} from "@sigla/social/server";
import { verifySession } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { defaultEdgeCache, type EdgeCachePort } from "../../platform/cacheStorage";
import { csamGate } from "../../platform/csamScan";
import { BEARER_WS_PROTOCOL, socketCredential, upgradeResponse } from "../users/socketProtocol";
import {
  userActor,
  userErrorResponse,
  userIp,
  userMethodGate,
  userRateLimit,
  userRuntime,
} from "../users/userHttp";
import { appealsRoutes } from "./appealsRoutes";
import { groupErrorResponse, groupRoutes } from "./groupRoutes";
import { marketGroupRoutes } from "./marketGroupRoutes";
import { actorOf, requireActor } from "./socialAuth";
import { dmServer } from "./socialServer";
import { CHANNEL_READ_RECEIPTS_HEADER, CHANNEL_USER_HEADER } from "./socialSocket";
import { systemNotificationRoutes } from "./systemNotificationRoutes";

export const socialRoutes = new Hono<ServerEnv>();

socialRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});
socialRoutes.use("*", async (c, next) => {
  await userRateLimit(c.env.USER_LIMIT_120, `request:${userIp(c.req.raw.headers)}`);
  await next();
});
const REPORT_ERROR_STATUS = {
  MESSAGE_NOT_FOUND: 404,
  REPORT_NOT_FOUND: 404,
  INVALID_REPORT: 400,
  REPORT_LIMIT: 429,
  FORBIDDEN: 403,
  OPS_REVIEW_REQUIRED: 409,
} as const;

socialRoutes.onError((error, c) => {
  if (error instanceof DmModerationError)
    return c.json({ error: error.code }, REPORT_ERROR_STATUS[error.code]);
  if (error instanceof DmTermsRequiredError) return c.json({ error: "DM_TERMS_REQUIRED" }, 403);
  if (error instanceof DmUnavailableError) return c.json({ error: "DM_UNAVAILABLE" }, 403);
  if (error instanceof DmRequestGateError) return c.json({ error: "DM_REQUEST_GATE" }, 403);
  if (error instanceof DmRequestLimitedError) return c.json({ error: "DM_REQUEST_LIMIT" }, 429);
  if (error instanceof SocialSettingsError) return c.json({ error: error.code }, 400);
  return groupErrorResponse(error, c) ?? userErrorResponse(error, c);
});

const mount = { base: SOCIAL_API_BASE } as const;
/** 私信 / 设置 / 群头全部要登录：会话门先于读体与解析入参（SIG-226）。 */
const authed = { ...mount, before: requireActor } as const;

mountEndpoint(
  socialRoutes,
  dmAvailabilityEndpoint,
  async ({ peer }, c) => {
    const actor = actorOf(c);
    return { mode: await dmServer(c).availability(actor, peer) };
  },
  authed,
);

mountEndpoint(
  socialRoutes,
  dmOpenEndpoint,
  async ({ peer }, c) => {
    const actor = actorOf(c);
    return dmServer(c).open(actor, peer);
  },
  authed,
);

/** 社交设置（ADR-0252 §5 / §21）：GET 读、PATCH 只改本次传的项；改已读回执对已有会话回溯生效（用例里推 DO）。 */
mountEndpoint(
  socialRoutes,
  socialSettingsEndpoint,
  async (_input, c) => dmServer(c).readSettings(actorOf(c)),
  authed,
);

mountEndpoint(
  socialRoutes,
  updateSocialSettingsEndpoint,
  async (update, c) => dmServer(c).updateSettings(actorOf(c), update),
  authed,
);

/**
 * 社区规则同意（App Store 1.2，SIGLA-2147）：首次使用私信前必须同意一次。
 * open 在未同意时回 403 `DM_TERMS_REQUIRED`，两壳据它先弹同意页。
 */
mountEndpoint(
  socialRoutes,
  dmTermsEndpoint,
  async (_input, c) => dmServer(c).terms(actorOf(c), false),
  authed,
);

mountEndpoint(
  socialRoutes,
  acceptDmTermsEndpoint,
  async (_input, c) => dmServer(c).terms(actorOf(c), true),
  authed,
);

/**
 * 举报一条私信（SIGLA-2147）：按消息 ID 落库 + 冻结证据快照（含图片副本），对方随后撤回也不影响复核。
 * 非成员 / 已撤回消息同一个 404，不泄露会话是否存在。新举报与重复举报都回 201，重复的 `duplicate = true`。
 */
mountEndpoint(
  socialRoutes,
  reportDmMessageEndpoint,
  async ({ conversationId, messageId, reason, detail }, c) => {
    if (!isDirectConversationId(conversationId) || !CLIENT_MESSAGE_ID_PATTERN.test(messageId))
      throw new HTTPException(404, { message: "MESSAGE_NOT_FOUND" });
    const actor = actorOf(c);
    // 用例拒绝（`DmModerationError`）由 socialRoutes.onError 按 `REPORT_ERROR_STATUS` 落成 `{ error }`。
    const result = await dmServer(c).reportMessage({
      conversationId,
      reporterId: actor,
      messageId,
      reason,
      detail: detail ?? null,
      now: new Date(c.get("nowMs")).toISOString(),
    });
    return {
      reportId: result.report.reportId,
      status: result.report.status,
      duplicate: result.duplicate,
    };
  },
  authed,
);

/**
 * 举报一个账户（SIGLA-2148 定稿）：私信头部菜单 Report @handle…，目标是 `target_user_id`，
 * 原因与消息举报同一套。同一个人重复举报幂等；对方不存在 / 已注销 / 举报自己 → 404。
 */
mountEndpoint(
  socialRoutes,
  reportDmUserEndpoint,
  async ({ userId, reason, detail }, c) => {
    const actor = actorOf(c);
    const outcome = await dmServer(c).reportAccount({
      reporterId: actor,
      targetUserId: userId,
      reason,
      detail: detail ?? null,
      now: new Date(c.get("nowMs")).toISOString(),
    });
    if (!outcome.ok) throw new HTTPException(404, { message: outcome.error });
    const { result } = outcome;
    return {
      reportId: result.report.reportId,
      status: result.report.status,
      duplicate: result.duplicate,
    };
  },
  authed,
);

/** 我的屏蔽列表（SIGLA-2306）：群消息折叠与后续设置页读面用；只回 ID，不泄露对方的视角。 */
mountEndpoint(
  socialRoutes,
  myBlocksEndpoint,
  async (_input, c) => ({ userIds: await dmServer(c).blockedUserIds(actorOf(c)) }),
  authed,
);

/** 图片上传体上限：单张编码后 ≤ 2 MB（客户端已压缩；服务端按魔数二次校验）。 */
socialRoutes.use(
  "/dm/:conversationId/media",
  bodyLimit({
    maxSize: DM_IMAGE_MAX_BYTES,
    onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
  }),
);

function positiveIntHeader(header: string | undefined): number | null {
  if (header === undefined || !/^\d{1,5}$/.test(header)) return null;
  const value = Number(header);
  return value > 0 && value <= 10_000 ? value : null;
}

/**
 * 上传一张私信图片（SIGLA-2144）：Worker 验会话 + 成员 + 魔数，向会话 DO 领一次性票据（key 只住服务端），
 * 写私有 R2 后把票据标完成。客户端拿到 token 后随消息发送；返回体不含对象 key / 公开 URL。
 */
socialRoutes.all("/dm/:conversationId/media", userMethodGate("POST"), async (c) => {
  const conversationId = c.req.param("conversationId");
  if (!isDirectConversationId(conversationId))
    return c.json({ error: "CONVERSATION_NOT_FOUND" }, 404);
  const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
  if (!conversations || !c.env.DM_MEDIA)
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const actor = await userActor(c, userRuntime(c));
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength === 0) return c.json({ error: "UNSUPPORTED_IMAGE_TYPE" }, 415);
  if (bytes.byteLength > DM_IMAGE_MAX_BYTES) return c.json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  const type = sniffDmImage(bytes);
  if (type === null) return c.json({ error: "UNSUPPORTED_IMAGE_TYPE" }, 415);
  const mime: DmImageMime = dmImageMimeOf(type);
  // CSAM 扫描（SIGLA-2147）：命中即拒收且不落 R2；生产未配置 / 扫描失败 fail closed。
  const csam = await csamGate(c.env, bytes, mime, {
    event: "dm_csam_match",
    conversationId,
    userId: actor,
  });
  if (!csam.ok) return c.json({ error: csam.error }, csam.status);
  const conversation = conversations.getByName(conversationId);
  const upload = await conversation.createMediaUpload({
    userId: actor,
    mime,
    size: bytes.byteLength,
    width: positiveIntHeader(c.req.query("width")),
    height: positiveIntHeader(c.req.query("height")),
    now: new Date(c.get("nowMs")).toISOString(),
    nowMs: c.get("nowMs"),
  });
  if (upload === null) return c.json({ error: "CONVERSATION_NOT_FOUND" }, 404);
  try {
    await c.env.DM_MEDIA.put(upload.objectKey, bytes, {
      httpMetadata: { contentType: mime, cacheControl: "private, max-age=31536000, immutable" },
    });
  } catch {
    await conversation.discardMediaUpload(actor, upload.token);
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  }
  if (
    !(await conversation.completeMediaUpload({
      userId: actor,
      token: upload.token,
      size: bytes.byteLength,
      now: new Date(c.get("nowMs")).toISOString(),
      nowMs: c.get("nowMs"),
    }))
  ) {
    await c.env.DM_MEDIA.delete(upload.objectKey).catch(() => undefined);
    return c.json({ error: "UPLOAD_EXPIRED" }, 410);
  }
  return c.json({ token: upload.token, expiresAt: upload.expiresAt });
});

/**
 * 读一张私信图片（SIGLA-2144）：Worker 验会话，再让会话 DO 校验成员与「这条消息确实有这张」。
 * `?variant=thumb` 走 Image Transformations（私有 R2 字节直接喂 Images binding，不需要公开 URL）。
 */
socialRoutes.all(
  "/dm/:conversationId/media/:messageId/:position",
  userMethodGate("GET"),
  async (c) => {
    const conversationId = c.req.param("conversationId");
    const messageId = c.req.param("messageId");
    if (!isDirectConversationId(conversationId) || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(messageId))
      return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
    const position = Number(c.req.param("position"));
    if (!Number.isSafeInteger(position) || position < 0 || position > 3)
      return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
    const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
    if (!conversations || !c.env.DM_MEDIA)
      throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
    const actor = await userActor(c, userRuntime(c));
    const attachment = await conversations
      .getByName(conversationId)
      .mediaObjectFor(actor, messageId, position);
    if (attachment === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
    const object = await c.env.DM_MEDIA.get(attachment.objectKey);
    if (object === null) return c.json({ error: "MEDIA_NOT_FOUND" }, 404);
    if (c.req.query("variant") === "thumb" && c.env.IMAGES) {
      try {
        const result = await c.env.IMAGES.input(object.body as ReadableStream<Uint8Array>)
          .transform({ width: DM_IMAGE_THUMB_WIDTH, fit: "scale-down" })
          .output({ format: "image/webp", quality: 80 });
        const transformed = result.response();
        c.header("Cache-Control", "private, max-age=86400");
        return new Response(transformed.body, {
          status: 200,
          headers: {
            "Content-Type": result.contentType(),
            "Cache-Control": "private, max-age=86400",
          },
        });
      } catch {
        // 本地低配 Images 不支持的参数：退回原图，不让缩略图失败挡住整张图。
      }
    }
    c.header("Cache-Control", "private, max-age=31536000, immutable");
    return c.body(object.body, 200, {
      "Content-Type": attachment.mime,
      "Content-Length": String(object.size),
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  },
);

/** WS 升级前的共用门：要求升级头、子协议里的 Bearer 有效；返回 user_id 与给 DO 的请求（带内部身份头）。 */
async function socketActor(c: Context<ServerEnv>) {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    throw new HTTPException(426, { message: "UPGRADE_REQUIRED" });
  const token = socketCredential(c.req.raw.headers, BEARER_WS_PROTOCOL);
  if (!token) throw new HTTPException(401, { message: "SESSION_INVALID" });
  const session = await verifySession(userRuntime(c), token, c.get("nowMs"));
  if (!session) throw new HTTPException(401, { message: "SESSION_INVALID" });
  const headers = new Headers(c.req.raw.headers);
  headers.set(CHANNEL_USER_HEADER, session.userId);
  return { userId: session.userId, request: new Request(c.req.raw, { headers }) };
}

socialRoutes.all("/dm/:conversationId/socket", userMethodGate("GET"), async (c) => {
  const conversationId = c.req.param("conversationId");
  // 🔒 先验 ID 形状再 getByName：畸形名字不能让 Worker 为任意名字实例化 DO。
  if (!isDirectConversationId(conversationId))
    return c.json({ error: "CONVERSATION_NOT_FOUND" }, 404);
  const conversations = c.env.SOCIAL_DIRECT_CONVERSATION;
  if (!conversations) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const { userId, request } = await socketActor(c);
  const headers = new Headers(request.headers);
  headers.set(
    CHANNEL_READ_RECEIPTS_HEADER,
    (await dmServer(c).readReceiptsEnabled(userId)) ? "1" : "0",
  );
  return upgradeResponse(
    await conversations.getByName(conversationId).fetch(new Request(request, { headers })),
  );
});

socialRoutes.all("/inbox/socket", userMethodGate("GET"), async (c) => {
  const inboxes = c.env.SOCIAL_INBOX;
  if (!inboxes) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const { userId, request } = await socketActor(c);
  return upgradeResponse(await inboxes.getByName(userId).fetch(request));
});

/**
 * 群头拉取（ADR-0281 §5，SIGLA-2290）：先问本人收件箱 DO 拿已加入的群与角色（不信客户端给的群列表，
 * 免得被拿来探测私密群），再逐群读群头；每群经边缘缓存 5 秒，staff 频道只给 moderator 及以上。
 */
mountEndpoint(
  socialRoutes,
  groupHeadsEndpoint,
  async (_input, c) => {
    const inboxes = c.env.SOCIAL_INBOX;
    const groups = c.env.SOCIAL_GROUP;
    if (!inboxes || !groups) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
    const actor = actorOf(c);
    const refs = await inboxes.getByName(actor).joinedGroups();
    const cache = defaultEdgeCache();
    const heads = await Promise.all(
      refs.map(async (ref): Promise<GroupHeadView | null> => {
        const snapshot = await readCachedGroupHead(cache, groups, ref.groupId);
        if (snapshot === null) return null;
        const reader = { kind: "member" as const, role: ref.role };
        const channels = snapshot.channels.filter((channel) =>
          canReadGroupChannel(reader, channel.audience),
        );
        if (channels.length === 0) return null;
        const visible = new Set(channels.map((channel) => channel.channelId));
        return {
          groupId: snapshot.groupId,
          name: snapshot.name,
          visibility: snapshot.visibility,
          archived: snapshot.archived,
          myRole: ref.role,
          channels,
          latest:
            snapshot.latest !== null && visible.has(snapshot.latest.channelId)
              ? snapshot.latest
              : null,
          groupKey: snapshot.groupKey,
          official: snapshot.official,
          iconUrl: snapshot.iconUrl,
        };
      }),
    );
    const response: GroupHeadsResponse = {
      groups: heads.filter((head): head is GroupHeadView => head !== null),
      at: new Date(c.get("nowMs")).toISOString(),
    };
    return response;
  },
  authed,
);

/**
 * 一份群头的边缘缓存读取（ADR-0281 §5：每个机房每 5 秒至多打一次群 DO）。
 * 缓存里存的是**未按角色过滤**的完整快照，过滤在调用方按请求者的角色做。
 * 键带快照形状版本：v2 = 加了头像素材（SIGLA-2332），旧形状的缓存不会被新代码读到。
 */
async function readCachedGroupHead(
  cache: EdgeCachePort | undefined,
  groups: NonNullable<ServerEnv["Bindings"]["SOCIAL_GROUP"]>,
  groupId: string,
): Promise<GroupHeadSnapshot | null> {
  const key = `https://cache.sigla.invalid/social/group-heads/v2/${groupId}`;
  if (cache !== undefined) {
    const hit = await cache.match(key);
    if (hit !== undefined) {
      const cached: GroupHeadSnapshot = await hit.json();
      return cached;
    }
  }
  const snapshot = await groups.getByName(groupId).head();
  if (snapshot === null) return null;
  if (cache !== undefined) {
    await cache.put(
      key,
      new Response(JSON.stringify(snapshot), {
        headers: { "cache-control": `public, max-age=${GROUP_HEADS_CACHE_SECONDS}` },
      }),
    );
  }
  return snapshot;
}

// 群聊（ADR-0279，SIGLA-2289）。
socialRoutes.route("/appeals", appealsRoutes);
socialRoutes.route("/notifications", systemNotificationRoutes);
socialRoutes.route("/groups", groupRoutes);
socialRoutes.route("/market-groups", marketGroupRoutes);

socialRoutes.all("*", (c) => c.json({ error: "ROUTE_NOT_FOUND" }, 404));

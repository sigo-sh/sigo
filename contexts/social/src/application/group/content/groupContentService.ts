// 群内容读写的 Worker 侧编排（SIG-42，从 groupRoutes 搬来）：历史（热窗口 + R2 冷段 + 访客快照缓存）、置顶、
// 发言者视图、群图片上传 / 会话读授权、扇出分片 WS 接入。
// 读者资格、发言权、票据都由群 DO 现场判；这里只管 DO 之外的事实：冷历史段（R2 / 边缘缓存）、用户名与
// 「公开交易表现」（USER_DB）、成员角色投影（SOCIAL_DB）、运营身份、图片字节的嗅探 / CSAM / R2 写。
// 拒绝一律用结果联合，HTTP 状态映射留在壳。
import {
  DM_IMAGE_MAX_BYTES,
  dmImageMimeOf,
  sniffDmImage,
  type DmImageMime,
} from "../../../domain/dm/dmMedia";
import type { GroupRole } from "../../../domain/social.types";
import {
  GROUP_HISTORY_PAGE_SIZE,
  type GroupMessageView,
  type GroupPinView,
  type GroupRpcError,
  type GroupSpeakerView,
} from "../../../domain/value-objects/groupProtocol";
import { verifyGroupTicket } from "../../../infrastructure/ticket/groupTicket";
import type {
  GroupImageRejection,
  GroupImageScan,
  GroupObjectStore,
} from "../../ports/groupImageStorage";
import type { SocialStandingService } from "../../standing/socialStanding";
import type { GroupHost } from "../entry/groupEntry";
import type { GroupHistoryResult } from "../groupArchive";
import { readGroupArchivePage, type GroupArchiveReader } from "../groupArchiveHistory";
import type { GroupChannelAccess } from "../groupAuthority";
import type { GroupMediaUploadOutcome } from "../groupMedia";
import type { GroupOutcome } from "../groupOutcome";

/** 交给扇出分片的连接身份（壳的 `GroupConnection` 同形）：分片不再验签。 */
export interface GroupSocketConnection {
  readonly groupId: string;
  readonly userId: string;
  readonly role: GroupRole | null;
  /** 绑定的运营账号（ADR-0283 §6）：分片只对这类连接在写前复核运营身份。 */
  readonly operatorCandidate: boolean;
}

/** 群 DO + 扇出分片 DO 的内容 RPC 面（`SocialGroup` / `SocialGroupFanout` 实现；测试用 `createFakeGroupHost`）。 */
export interface GroupContentHost {
  view: GroupHost["view"];
  /** 读路径准入：只判封禁与频道可读性，不读正文。 */
  access(groupId: string, userId: string | null, channelId: string): Promise<GroupChannelAccess>;
  history(
    groupId: string,
    input: {
      readonly userId: string | null;
      readonly channelId: string;
      readonly before: number | null;
      readonly limit: number;
    },
  ): Promise<GroupHistoryResult | "BANNED" | null>;
  pins(
    groupId: string,
    userId: string | null,
    channelId: string,
  ): Promise<readonly GroupPinView[] | null>;
  createMediaUpload(
    groupId: string,
    input: {
      readonly userId: string;
      readonly channelId: string;
      readonly uploadId: string;
      readonly mime: DmImageMime;
      readonly size: number;
      readonly width: number | null;
      readonly height: number | null;
    },
  ): Promise<GroupMediaUploadOutcome>;
  /** false = 票据不属于该成员 / 已过期。 */
  completeMediaUpload(
    groupId: string,
    input: { readonly userId: string; readonly token: string; readonly size: number },
  ): Promise<boolean>;
  discardMediaUpload(groupId: string, userId: string, token: string): Promise<void>;
  mediaObjectFor(
    groupId: string,
    userId: string | null,
    messageId: string,
    position: number,
  ): Promise<{ readonly objectKey: string; readonly mime: DmImageMime } | null>;
  /** 把 WS 升级请求转给第 `shard` 个扇出分片，连接身份随内部头带过去。 */
  openFanout(
    groupId: string,
    shard: number,
    connection: GroupSocketConnection,
    upgrade: Request,
  ): Promise<Response>;
}

export interface GroupHistoryBody {
  readonly messages: readonly GroupMessageView[];
  readonly hasOlder: boolean;
}

/** 访客最新一页的边缘快照缓存（按 `(groupId, channelId, headSeq)` 寻址）。 */
export interface GroupSnapshotCache {
  get(key: string): Promise<GroupHistoryBody | null>;
  put(key: string, body: GroupHistoryBody, maxAgeSeconds: number): Promise<void>;
}

export interface GroupContentDependencies {
  readonly host: GroupContentHost;
  readonly standing: Pick<SocialStandingService, "operatorIdOf">;
  readonly users: {
    /** 未注销用户才有结果。 */
    findUser(userId: string): Promise<{
      readonly username: string | null;
      readonly showTradingStats: boolean;
      readonly walletAddress: string;
    } | null>;
  };
  /** SOCIAL_DB 成员投影里的角色（非成员不出现）。 */
  readonly roles: (
    groupId: string,
    userIds: readonly string[],
  ) => Promise<ReadonlyMap<string, GroupRole>>;
  /** 冷历史读端口（边缘缓存 → 私有 R2）。 */
  readonly archive: () => GroupArchiveReader;
  /** 没有边缘缓存（本地 / 测试宿主）= null。 */
  readonly snapshotCache: GroupSnapshotCache | null;
  readonly objects: GroupObjectStore;
  readonly scanImage: GroupImageScan;
  readonly newUlid: () => string;
  /** 一次性访客 id（只用于分片内标识，不落库、不能发言）。 */
  readonly newGuestId: () => string;
  /** 领票 HMAC 密钥；按需取（缺配置由壳在真用到时 503）。 */
  readonly ticketSecret: () => string;
}

export type GroupMediaUploadError = GroupRpcError | GroupImageRejection | "UPLOAD_EXPIRED";

export interface GroupContentService {
  /**
   * 历史一页（ADR-0279 §7）：群 DO 给热窗口；不够一页且更早的已归档，按读计划直读 R2 段补齐（正文不经群 DO），
   * 读计划过期就重要一次。访客读最新一页走 2 秒快照缓存（`snapshot` = HIT / MISS；没有缓存 = null）。
   */
  history(
    viewerId: string | null,
    groupId: string,
    channelId: string,
    query: { readonly before?: number; readonly limit?: number },
  ): Promise<
    GroupOutcome<
      { readonly body: GroupHistoryBody; readonly snapshot: "HIT" | "MISS" | null },
      "BANNED" | "CHANNEL_NOT_FOUND" | "SERVICE_UNAVAILABLE"
    >
  >;
  /** 置顶列表（归档群照常可读；读不到这个频道与不存在同答）。 */
  pins(
    viewerId: string | null,
    groupId: string,
    channelId: string,
  ): Promise<GroupOutcome<readonly GroupPinView[], "CHANNEL_NOT_FOUND">>;
  /** 发言者视图：地址只在本人开启「公开交易表现」时给；读不到这个群与不存在同答。 */
  speakers(
    viewerId: string | null,
    groupId: string,
    userIds: readonly string[],
  ): Promise<GroupOutcome<readonly GroupSpeakerView[], "GROUP_NOT_FOUND">>;
  /** 上传一张群图片：魔数 → CSAM → 群 DO 领一次性票据 → 写私有 R2 → 标完成。返回体不含对象 key。 */
  uploadMedia(
    actorId: string,
    groupId: string,
    channelId: string,
    input: {
      readonly bytes: Uint8Array;
      readonly width: number | null;
      readonly height: number | null;
    },
  ): Promise<
    GroupOutcome<{ readonly token: string; readonly expiresAt: number }, GroupMediaUploadError>
  >;
  /** 会话读授权：读得到且 visible → 对象坐标。 */
  mediaObject(
    viewerId: string | null,
    groupId: string,
    messageId: string,
    position: number,
  ): Promise<
    GroupOutcome<{ readonly objectKey: string; readonly mime: DmImageMime }, "MEDIA_NOT_FOUND">
  >;
  /** 扇出分片 WS 接入：验票据（无效 / 过期 = TICKET_INVALID）→ 现查运营身份 → 转给分片。 */
  connect(
    groupId: string,
    ticket: string | null,
    upgrade: Request,
    nowMs: number,
  ): Promise<GroupOutcome<Response, "TICKET_INVALID">>;
}

/** 访客快照缓存时长（秒）：热群 1 万人同时打开同一 head，打到群 DO 的只剩每机房每 2 秒 1 次。 */
export const GROUP_SNAPSHOT_CACHE_SECONDS = 2;

/** 群图片对象：按上传 ID 寻址、私有。 */
const GROUP_MEDIA_CACHE_CONTROL = "private, max-age=31536000, immutable";

export function groupSnapshotCacheKey(groupId: string, channelId: string, headSeq: number): string {
  return `https://cache.sigla.invalid/social/group-snapshot/v1/${groupId}/${channelId}/${headSeq}`;
}

export function createGroupContent(deps: GroupContentDependencies): GroupContentService {
  return {
    async history(viewerId, groupId, channelId, query) {
      const access = await deps.host.access(groupId, viewerId, channelId);
      if (access.kind === "banned") return { ok: false, error: "BANNED" };
      if (access.kind === "denied") return { ok: false, error: "CHANNEL_NOT_FOUND" };
      // 只缓存「访客读最新一页」：同一频道对所有访客都相同（受众固定），按人不同的封禁判定在缓存之前。
      const cache = query.before === undefined && viewerId === null ? deps.snapshotCache : null;
      const cacheKey = groupSnapshotCacheKey(groupId, channelId, access.lastSeq);
      if (cache !== null) {
        const hit = await cache.get(cacheKey);
        if (hit !== null) return { ok: true, value: { body: hit, snapshot: "HIT" } };
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const page = await deps.host.history(groupId, {
          userId: viewerId,
          channelId,
          before: query.before ?? null,
          limit: query.limit ?? GROUP_HISTORY_PAGE_SIZE,
        });
        if (page === "BANNED") return { ok: false, error: "BANNED" };
        if (page === null) return { ok: false, error: "CHANNEL_NOT_FOUND" };
        let body: GroupHistoryBody;
        if (page.archive === null) {
          body = { messages: page.messages, hasOlder: page.hasOlder };
        } else {
          const cold = await readGroupArchivePage(page.archive, deps.archive());
          // 段刚被重写、旧对象已删：读计划过期，重新要一次。
          if (cold === "STALE") continue;
          body = { messages: [...cold.messages, ...page.messages], hasOlder: cold.hasOlder };
        }
        if (cache !== null)
          await cache.put(cacheKey, body, GROUP_SNAPSHOT_CACHE_SECONDS).catch(() => undefined);
        return { ok: true, value: { body, snapshot: cache === null ? null : "MISS" } };
      }
      return { ok: false, error: "SERVICE_UNAVAILABLE" };
    },

    async pins(viewerId, groupId, channelId) {
      const pins = await deps.host.pins(groupId, viewerId, channelId);
      return pins === null ? { ok: false, error: "CHANNEL_NOT_FOUND" } : { ok: true, value: pins };
    },

    async speakers(viewerId, groupId, userIds) {
      // 读不到这个群（不存在 / 私密群非成员 / 被封禁）与群不存在同答：不泄露存在性。
      const view = await deps.host.view(groupId, viewerId);
      if (view === null || view.banned) return { ok: false, error: "GROUP_NOT_FOUND" };
      // 角色读成员投影、运营身份按运营人员目录现查，都由服务端下发（SIGLA-2329）。
      const roles = await deps.roles(groupId, userIds);
      const speakers = await Promise.all(
        userIds.map(async (userId): Promise<GroupSpeakerView> => {
          const [user, operatorId] = await Promise.all([
            deps.users.findUser(userId),
            deps.standing.operatorIdOf(userId),
          ]);
          const base = { userId, role: roles.get(userId) ?? null, operator: operatorId !== null };
          // 地址只在本人开启「公开交易表现」时给（ADR-0247 / ADR-0278 §12）；运营账号的开关恒关。
          if (user === null || user.username === null || !user.showTradingStats) return base;
          return { ...base, address: user.walletAddress.toLowerCase() };
        }),
      );
      return { ok: true, value: speakers };
    },

    async uploadMedia(actorId, groupId, channelId, input) {
      const { bytes } = input;
      if (bytes.byteLength === 0) return { ok: false, error: "UNSUPPORTED_IMAGE_TYPE" };
      if (bytes.byteLength > DM_IMAGE_MAX_BYTES) return { ok: false, error: "PAYLOAD_TOO_LARGE" };
      const type = sniffDmImage(bytes);
      if (type === null) return { ok: false, error: "UNSUPPORTED_IMAGE_TYPE" };
      const mime = dmImageMimeOf(type);
      const scanned = await deps.scanImage(bytes, mime, { groupId, channelId, userId: actorId });
      if (!scanned.ok) return scanned;
      // 票据现场判成员 / 发言权 / 归档；对象 key 只住服务端。
      const upload = await deps.host.createMediaUpload(groupId, {
        userId: actorId,
        channelId,
        uploadId: deps.newUlid(),
        mime,
        size: bytes.byteLength,
        width: input.width,
        height: input.height,
      });
      if (!upload.ok) return upload;
      try {
        await deps.objects.put(upload.objectKey, bytes, mime, GROUP_MEDIA_CACHE_CONTROL);
      } catch {
        await deps.host.discardMediaUpload(groupId, actorId, upload.token);
        return { ok: false, error: "SERVICE_UNAVAILABLE" };
      }
      const completed = await deps.host.completeMediaUpload(groupId, {
        userId: actorId,
        token: upload.token,
        size: bytes.byteLength,
      });
      if (!completed) {
        await deps.objects.delete(upload.objectKey).catch(() => undefined);
        return { ok: false, error: "UPLOAD_EXPIRED" };
      }
      return { ok: true, value: { token: upload.token, expiresAt: upload.expiresAt } };
    },

    async mediaObject(viewerId, groupId, messageId, position) {
      const attachment = await deps.host.mediaObjectFor(groupId, viewerId, messageId, position);
      return attachment === null
        ? { ok: false, error: "MEDIA_NOT_FOUND" }
        : { ok: true, value: attachment };
    },

    async connect(groupId, ticket, upgrade, nowMs) {
      const claims =
        ticket === null
          ? null
          : await verifyGroupTicket(deps.ticketSecret(), ticket, { groupId, nowMs });
      if (claims === null) return { ok: false, error: "TICKET_INVALID" };
      // 匿名访客票据（SIGLA-2297）：每次连接给一个一次性访客 id。
      const userId = claims.userId ?? deps.newGuestId();
      // 领票时现查一次运营身份（ADR-0283 §6）：分片只对这类连接在写前复核，避免所有成员每 60 秒查一次 D1。
      const operatorCandidate =
        claims.userId === null ? false : (await deps.standing.operatorIdOf(userId)) !== null;
      return {
        ok: true,
        value: await deps.host.openFanout(
          groupId,
          claims.shard,
          { groupId, userId, role: claims.role, operatorCandidate },
          upgrade,
        ),
      };
    },
  };
}

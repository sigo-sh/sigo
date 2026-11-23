import { DurableObject } from "cloudflare:workers";

import { runAlarm } from "@sigla/durable-work";
import {
  GROUP_BATCH_FRAME,
  GROUP_HELLO_FRAME,
  GROUP_MESSAGE_CHANGE_FRAME,
  GROUP_NOTICE_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_PINS_FRAME,
  GROUP_PROFILE_FRAME,
  GROUP_REVOKED_FRAME,
  GROUP_RPC_RESULT_FRAME,
  GROUP_TICKET_WS_PROTOCOL,
  groupClientFrameSchema,
} from "@sigla/social/contract";
import {
  canReadGroupChannel,
  createGroupBatcher,
  foldGroupHeldMessage,
  GROUP_FANOUT_REPORT_INTERVAL_MS,
  GROUP_SUBMIT_BATCH_MS,
  isGroupChannelId,
  type ChannelAudience,
  type GroupBatchFrame,
  type GroupHelloFrame,
  type GroupMessageChangeFrame,
  type GroupMessageView,
  type GroupNoticeFrame,
  type GroupNoticeView,
  type GroupOnlineFrame,
  type GroupPinsFrame,
  type GroupPinView,
  type GroupReader,
  type GroupRevokedFrame,
  type GroupRole,
  type GroupRpcError,
  type GroupRpcResult,
} from "@sigla/social/server";

import type { Env } from "../../bindings";
import { recordGroupShard } from "../../platform/socialMetrics";
import { closeReplyCode } from "../users/socketProtocol";
import type { GroupSubmission } from "./SocialGroup";
import { GROUP_CONNECTION_HEADER, parseClientFrame, sendFrame } from "./socialSocket";
import { socialStandingFromEnv } from "./socialStandingPorts";

/** 每条连接的休眠 attachment：票据里的身份快照（领票时群 DO 判过）+ 正在看的频道。 */
interface FanoutAttachment {
  readonly userId: string;
  readonly role: GroupRole | null;
  /** 绑定的运营账号（ADR-0283 §6）：写前只对这类连接复核运营身份，别的连接不查 D1。 */
  readonly operatorCandidate: boolean;
  /** null = 还没声明，只收 head。 */
  readonly watching: string | null;
}

/** Worker 验过票据后经内部头交给分片的连接身份。 */
export interface GroupConnection {
  readonly groupId: string;
  readonly userId: string;
  readonly role: GroupRole | null;
  /** 绑定的运营账号（ADR-0283 §6）：领票时 Worker 现查；分片只对这类连接在写前复核运营身份。 */
  readonly operatorCandidate?: boolean;
}

/** 群 DO 推来的一个合批窗口：按频道分组，组内按 seq 正序，已落库。 */
export interface GroupFanoutBatch {
  /** 群资料 / 频道表 / 成员角色变了：给本群所有连接发一帧，客户端重拉群视图。 */
  readonly profile?: boolean;
  /** 公开群转私密（SIGLA-2329）：所有访客连接（`role = null`）发 `private` 撤权帧并关闭。 */
  readonly revokeVisitors?: boolean;
  /** 处置撤权（封禁 / 移出 / 社交撤权）：按 userId 发撤权帧并关闭在线连接。 */
  readonly revoked?: readonly {
    readonly userId: string;
    readonly reason: GroupRevokedFrame["reason"];
  }[];
  /** 处置通知（只发给 userId 匹配的连接）。 */
  readonly notices?: readonly {
    readonly userId: string;
    readonly notice: GroupNoticeView;
  }[];
  readonly channels: readonly {
    readonly channelId: string;
    readonly audience: ChannelAudience;
    readonly messages: readonly GroupMessageView[];
    /** 编辑 / 撤回 / 表情改写过的消息（只发给正在看这个频道的连接）。 */
    readonly changes: readonly GroupMessageView[];
    /** 置顶列表变化（null = 没变；只发给正在看这个频道的连接）。 */
    readonly pins: readonly GroupPinView[] | null;
    readonly lastSeq: number;
  }[];
}

type PendingSubmission = GroupSubmission & {
  readonly reply: (result: GroupRpcResult) => void;
  readonly rpcId: string;
};

/**
 * 客户端帧按契约（`@sigla/social/contract` 的 `groupClientFrameSchema`）严格解析：方法外 / 入参形状不对 → 带得出请求号就回
 * `BAD_REQUEST`，否则丢掉。业务校验（长度、时限、权限）仍在 DO 的用例里。
 */
function failure(id: string, error: GroupRpcError, retryAfterSeconds?: number): GroupRpcResult {
  return {
    type: GROUP_RPC_RESULT_FRAME,
    id,
    ok: false,
    error,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
}

function readerOf(attachment: FanoutAttachment): GroupReader {
  return attachment.role === null ? { kind: "viewer" } : { kind: "member", role: attachment.role };
}

/**
 * 群扇出分片（ADR-0279 §1 §2）：DO 名 = `groupId:shardIndex`，没有任何持久状态，随时可丢——客户端重连即恢复。
 * 持有正在看这个群的 WebSocket（Hibernation），广播群 DO 推来的批次；把客户端的写按 50 ms 合批转给群 DO（写入权威）。
 * 不逐连接、不逐帧鉴权：身份来自领票时签的票据（Worker 已验签）；发言权限由群 DO 现场判定。
 *
 * 主动 / 被动频道：一条连接只对正在看的频道（`watch`）收全文，本群其它频道只收 head，合进同一帧。
 * 有连接期间 alarm 每 5 秒向群 DO 汇报连接数（成员 / 访客分计），拿回在线总数，变了就下发；连接排空后报一次 0 并停表。
 */
export class SocialGroupFanout extends DurableObject<Env> {
  private readonly submitBatcher = createGroupBatcher<PendingSubmission>({
    windowMs: GROUP_SUBMIT_BATCH_MS,
    flush: (items) => this.forwardSubmissions(items),
  });
  /** 上次下发的在线数（内存；休眠醒来后丢失 = 下个节拍重发一次，无害）。 */
  private lastOnline: number | null = null;
  /** 本节拍内的计数，随汇报写进 Analytics Engine。 */
  private frames = 0;
  private submitRpcs = 0;

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
    const raw = request.headers.get(GROUP_CONNECTION_HEADER);
    const connection = raw === null ? null : (JSON.parse(raw) as GroupConnection);
    const groups = this.env.SOCIAL_GROUP;
    if (connection === null || !groups)
      return Response.json({ error: "GROUP_NOT_FOUND" }, { status: 404 });
    // 连接时不下发历史（ADR-0279 §7）：只给各频道最新序号与在线数，客户端自己按游标 HTTP 补拉。
    const hello = await groups.getByName(connection.groupId).hello(connection.userId);
    if (hello === null) return Response.json({ error: "GROUP_NOT_FOUND" }, { status: 404 });
    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [connection.userId]);
    server.serializeAttachment({
      userId: connection.userId,
      role: connection.role,
      operatorCandidate: connection.operatorCandidate === true,
      watching: null,
    } satisfies FanoutAttachment);
    server.send(
      JSON.stringify({
        type: GROUP_HELLO_FRAME,
        groupId: connection.groupId,
        role: connection.role,
        heads: hello.heads,
        online: hello.online,
      } satisfies GroupHelloFrame),
    );
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + GROUP_FANOUT_REPORT_INTERVAL_MS);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": GROUP_TICKET_WS_PROTOCOL },
    });
  }

  /**
   * 群 DO 推来的已落库批次：每条连接只拿它能读的频道（按票据里的角色快照判受众；staff 频道不发给成员 / 访客，
   * 角色变更的主动降级归 SIGLA-2305）。正在看的频道给新消息全文与改写帧，其它频道只给 head；置顶帧只给正在看的频道。
   * 同「角色 × 正在看的频道」的连接共用一份序列化结果。
   */
  deliver(batch: GroupFanoutBatch): void {
    const revoked = new Map((batch.revoked ?? []).map((item) => [item.userId, item.reason]));
    const notices = new Map((batch.notices ?? []).map((item) => [item.userId, item.notice]));
    const payloadGroups = new Map<
      string,
      { batch: string | null; change: string | null; pins: string | null }
    >();
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as FanoutAttachment | null;
      if (attachment === null) continue;
      const revoke =
        revoked.get(attachment.userId) ??
        (batch.revokeVisitors === true && attachment.role === null ? "private" : undefined);
      if (revoke !== undefined) {
        try {
          socket.send(
            JSON.stringify({
              type: GROUP_REVOKED_FRAME,
              reason: revoke,
            } satisfies GroupRevokedFrame),
          );
        } catch {
          // 已断的连接不用管。
        }
        try {
          socket.close(4001, "revoked");
        } catch {
          // 同上。
        }
        continue;
      }
      const notice = notices.get(attachment.userId);
      if (notice !== undefined) {
        try {
          socket.send(
            JSON.stringify({ type: GROUP_NOTICE_FRAME, notice } satisfies GroupNoticeFrame),
          );
        } catch {
          // 断开的连接下次拉群视图补上。
        }
      }
      if (batch.profile === true) {
        try {
          socket.send(JSON.stringify({ type: GROUP_PROFILE_FRAME }));
          this.frames += 1;
        } catch {
          // 断开的连接重连后按游标补拉。
        }
      }
      const key = `${attachment.role ?? ""}|${attachment.watching ?? ""}|${attachment.userId}`;
      let payloads = payloadGroups.get(key);
      if (payloads === undefined) {
        const reader = readerOf(attachment);
        const readable = batch.channels.filter((channel) =>
          canReadGroupChannel(reader, channel.audience),
        );
        const watched = readable.filter((channel) => channel.channelId === attachment.watching);
        const fold = (message: GroupMessageView) =>
          foldGroupHeldMessage(message, attachment.userId);
        const changes = watched.flatMap((channel) => channel.changes).map(fold);
        const pins = watched.find((channel) => channel.pins !== null)?.pins ?? null;
        payloads = {
          batch:
            readable.length === 0
              ? null
              : JSON.stringify({
                  type: GROUP_BATCH_FRAME,
                  messages: watched.flatMap((channel) => channel.messages).map(fold),
                  heads: readable.map((channel) => ({
                    channelId: channel.channelId,
                    lastSeq: channel.lastSeq,
                  })),
                } satisfies GroupBatchFrame),
          change:
            changes.length === 0 || attachment.watching === null
              ? null
              : JSON.stringify({
                  type: GROUP_MESSAGE_CHANGE_FRAME,
                  channelId: attachment.watching,
                  messages: changes,
                } satisfies GroupMessageChangeFrame),
          pins:
            pins === null || attachment.watching === null
              ? null
              : JSON.stringify({
                  type: GROUP_PINS_FRAME,
                  channelId: attachment.watching,
                  pins,
                } satisfies GroupPinsFrame),
        };
        payloadGroups.set(key, payloads);
      }
      for (const payload of [payloads.batch, payloads.change, payloads.pins]) {
        if (payload === null) continue;
        try {
          socket.send(payload);
          this.frames += 1;
        } catch {
          // 断开的连接重连后按游标补拉。
        }
      }
    }
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    if (typeof data !== "string" || data.length > 16_384) return;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const checked = parseClientFrame(groupClientFrameSchema, raw, {
      card: "INVALID_CARD",
      attachments: "INVALID_ATTACHMENT",
      body: "INVALID_BODY",
    } as const);
    if (!checked.ok) {
      if (checked.id !== null)
        sendFrame(ws, {
          type: GROUP_RPC_RESULT_FRAME,
          id: checked.id,
          ok: false,
          error: checked.error,
        });
      return;
    }
    const frame = checked.frame;
    const reply = (result: GroupRpcResult) => {
      try {
        ws.send(JSON.stringify(result));
      } catch {
        // 连接已断：客户端重连后按 clientMessageId 重发（幂等）。
      }
    };
    const fail = (error: GroupRpcError) => reply(failure(frame.id, error));
    const attachment = ws.deserializeAttachment() as FanoutAttachment | null;
    if (attachment === null || !this.env.SOCIAL_GROUP) return fail("INTERNAL_ERROR");
    const params = (frame.params ?? {}) as {
      clientMessageId?: unknown;
      channelId?: unknown;
      body?: unknown;
      replyToSeq?: unknown;
      mentions?: unknown;
      cashtags?: unknown;
      attachments?: unknown;
      card?: unknown;
      seq?: unknown;
      emoji?: unknown;
      active?: unknown;
    };
    if (frame.method === "watch") {
      if (typeof params.channelId !== "string" || !isGroupChannelId(params.channelId))
        return fail("BAD_REQUEST");
      ws.serializeAttachment({
        ...attachment,
        watching: params.channelId,
      } satisfies FanoutAttachment);
      return reply({
        type: GROUP_RPC_RESULT_FRAME,
        id: frame.id,
        ok: true,
        result: { watching: params.channelId },
      });
    }
    // 其余方法都进 50 ms 合批交给群 DO（写入权威）：结果按下标回给各自的连接。
    const base = { senderId: attachment.userId, rpcId: frame.id, reply };
    if (frame.method === "send") {
      this.submitBatcher.push({
        ...base,
        method: "send",
        clientMessageId: params.clientMessageId,
        channelId: params.channelId,
        body: params.body,
        ...(params.replyToSeq === undefined ? {} : { replyToSeq: params.replyToSeq }),
        ...(params.mentions === undefined ? {} : { mentions: params.mentions }),
        ...(params.cashtags === undefined ? {} : { cashtags: params.cashtags }),
        ...(params.attachments === undefined ? {} : { attachments: params.attachments }),
        ...(params.card === undefined ? {} : { card: params.card }),
      });
      return;
    }
    if (frame.method === "edit") {
      this.submitBatcher.push({
        ...base,
        method: "edit",
        channelId: params.channelId,
        seq: params.seq,
        body: params.body,
        ...(params.mentions === undefined ? {} : { mentions: params.mentions }),
        ...(params.cashtags === undefined ? {} : { cashtags: params.cashtags }),
      });
      return;
    }
    if (frame.method === "unsend") {
      this.submitBatcher.push({
        ...base,
        method: "unsend",
        channelId: params.channelId,
        seq: params.seq,
      });
      return;
    }
    if (frame.method === "react") {
      this.submitBatcher.push({
        ...base,
        method: "react",
        channelId: params.channelId,
        seq: params.seq,
        emoji: params.emoji,
        active: params.active,
      });
      return;
    }
    this.submitBatcher.push({
      ...base,
      method: frame.method,
      channelId: params.channelId,
      seq: params.seq,
    });
  }

  /** 一个 50 ms 窗口的客户端写，一次 RPC 交给群 DO；结果按顺序回给各自的连接。 */
  private async forwardSubmissions(items: readonly PendingSubmission[]): Promise<void> {
    const groups = this.env.SOCIAL_GROUP;
    if (!groups) return;
    this.submitRpcs += 1;
    try {
      // 运营账号现查（ADR-0283 §6）：只对领票时标记为运营候选的连接复核；结果在边缘缓存 60 秒。
      const candidates = new Set<string>();
      for (const socket of this.ctx.getWebSockets()) {
        const attachment = socket.deserializeAttachment() as FanoutAttachment | null;
        if (attachment?.operatorCandidate === true) candidates.add(attachment.userId);
      }
      const nowMs = Date.now();
      const personaSenders = [
        ...new Set(
          items
            .filter(
              (item) =>
                (item.method === "send" || item.method === "edit") && candidates.has(item.senderId),
            )
            .map((item) => item.senderId),
        ),
      ];
      const operatorIds = new Map<string, string | null>();
      const standing = socialStandingFromEnv(this.env, nowMs);
      await Promise.all(
        personaSenders.map(async (userId) => {
          operatorIds.set(userId, await standing.operatorIdOf(userId));
        }),
      );
      const results = await groups.getByName(this.groupId()).submitBatch(
        items.map((item) => {
          const operatorId = operatorIds.get(item.senderId) ?? null;
          switch (item.method) {
            case "send":
              return {
                method: "send",
                senderId: item.senderId,
                clientMessageId: item.clientMessageId,
                channelId: item.channelId,
                body: item.body,
                ...(item.replyToSeq === undefined ? {} : { replyToSeq: item.replyToSeq }),
                ...(item.mentions === undefined ? {} : { mentions: item.mentions }),
                ...(item.cashtags === undefined ? {} : { cashtags: item.cashtags }),
                ...(item.attachments === undefined ? {} : { attachments: item.attachments }),
                ...(item.card === undefined ? {} : { card: item.card }),
                ...(operatorId === null ? {} : { operatorId }),
              };
            case "edit":
              return {
                method: "edit",
                senderId: item.senderId,
                channelId: item.channelId,
                seq: item.seq,
                body: item.body,
                ...(item.mentions === undefined ? {} : { mentions: item.mentions }),
                ...(item.cashtags === undefined ? {} : { cashtags: item.cashtags }),
                ...(operatorId === null ? {} : { operatorId }),
              };
            case "react":
              return {
                method: "react",
                senderId: item.senderId,
                channelId: item.channelId,
                seq: item.seq,
                emoji: item.emoji,
                active: item.active,
              };
            default:
              return {
                method: item.method,
                senderId: item.senderId,
                channelId: item.channelId,
                seq: item.seq,
              };
          }
        }),
      );
      items.forEach((item, index) => {
        const result = results[index];
        if (result === undefined || !result.ok)
          return item.reply(
            failure(item.rpcId, result?.error ?? "INTERNAL_ERROR", result?.retryAfterSeconds),
          );
        item.reply({
          type: GROUP_RPC_RESULT_FRAME,
          id: item.rpcId,
          ok: true,
          result: result.kind === "pins" ? { pins: result.pins } : { message: result.message },
        });
      });
    } catch (error) {
      console.error(JSON.stringify({ event: "group_submit_failed", message: String(error) }));
      for (const item of items) item.reply(failure(item.rpcId, "INTERNAL_ERROR"));
    }
  }

  /** 5 秒节拍：汇报连接数 → 拿回在线总数，变了就下发；写指标；还有连接就续表。 */
  override async alarm(): Promise<void> {
    await runAlarm(this.ctx.storage, {
      fallbackMs: GROUP_FANOUT_REPORT_INTERVAL_MS,
      tasks: [{ name: "fanout_report", run: () => this.report() }],
    });
  }

  /** 回下次要醒的时刻；没有连接了就 null。 */
  private async report(): Promise<number | null> {
    const sockets = this.ctx.getWebSockets();
    let members = 0;
    let viewers = 0;
    for (const socket of sockets) {
      const attachment = socket.deserializeAttachment() as FanoutAttachment | null;
      if (attachment === null) continue;
      if (readerOf(attachment).kind === "viewer") viewers += 1;
      else members += 1;
    }
    const groups = this.env.SOCIAL_GROUP;
    if (groups) {
      try {
        const { online } = await groups
          .getByName(this.groupId())
          .reportShard({ shard: this.shard(), connections: { members, viewers } });
        if (online !== this.lastOnline && sockets.length > 0) {
          const payload = JSON.stringify({
            type: GROUP_ONLINE_FRAME,
            online,
          } satisfies GroupOnlineFrame);
          for (const socket of sockets) {
            try {
              socket.send(payload);
              this.frames += 1;
            } catch {
              // 断开的连接不管。
            }
          }
          this.lastOnline = online;
        }
      } catch (error) {
        console.error(
          JSON.stringify({ event: "group_shard_report_failed", message: String(error) }),
        );
      }
    }
    recordGroupShard(this.env.SOCIAL_METRICS, this.groupId(), this.shard(), {
      members,
      viewers,
      frames: this.frames,
      submitRpcs: this.submitRpcs,
    });
    this.frames = 0;
    this.submitRpcs = 0;
    if (sockets.length > 0) return Date.now() + GROUP_FANOUT_REPORT_INTERVAL_MS;
    this.lastOnline = null;
    return null;
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    ws.close(closeReplyCode(code), "closed");
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("social group fanout durable object has no name");
    return name;
  }

  private groupId(): string {
    const name = this.name();
    return name.slice(0, name.lastIndexOf(":"));
  }

  private shard(): number {
    const name = this.name();
    return Number.parseInt(name.slice(name.lastIndexOf(":") + 1), 10);
  }
}

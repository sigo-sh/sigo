// 私信客户端的线上实现（ADR-0252 §16 / §19，SIGLA-2134）：HTTP 走 fetch，两条 WS 走平台的 `WebSocket`（浏览器 / RN 都有）。
// 凭据同手机待签通道：`Sec-WebSocket-Protocol: sigla.bearer, <token>`（浏览器 WS 带不了 Authorization 头，进 URL 又会落日志）。
// 断线按指数退避重连；会话 WS 记着已收到的游标、收件箱 WS 每次现读 rev，重连只补差。
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import type { ChannelSyncSink } from "../../application/ports/channelSyncTransport";
import {
  DmOfflineError,
  DmRequestBlockedError,
  DmRpcFailure,
  DmTermsRequiredError,
  DmUnavailableError,
  InboxRpcFailure,
  type DmConversationTransport,
  type DmHttpPort,
  type DmMediaPort,
  type DmMediaSource,
  type DmPresenceListener,
  type InboxConnection,
  type InboxTransport,
  type SocialDmClient,
} from "../../application/ports/dmTransport";
import {
  acceptDmTermsEndpoint,
  CHANNEL_DELTA_FRAME,
  CHANNEL_SYNC_FRAME,
  channelDeltaFrameSchema,
  channelSyncFrameSchema,
  DM_MEMBERS_FRAME,
  DM_READ_FRAME,
  DM_RPC_FRAME,
  DM_RPC_RESULT_FRAME,
  DM_TYPING_FRAME,
  dmAvailabilityEndpoint,
  dmMediaPath,
  dmMediaUploadPath,
  dmMediaUploadResponseSchema,
  dmMembersFrameSchema,
  dmOpenEndpoint,
  dmReadFrameSchema,
  dmRpcResultFrameSchema,
  dmRpcResults,
  dmSocketPath,
  dmTermsEndpoint,
  dmTypingFrameSchema,
  INBOX_DELTA_FRAME,
  INBOX_RPC_FRAME,
  INBOX_RPC_RESULT_FRAME,
  INBOX_SOCKET_PATH,
  INBOX_SYNC_FRAME,
  inboxDeltaFrameSchema,
  inboxRpcResultFrameSchema,
  inboxRpcResults,
  inboxSyncFrameSchema,
  myBlocksEndpoint,
  reportDmMessageEndpoint,
  reportDmUserEndpoint,
  socialSettingsEndpoint,
  updateSocialSettingsEndpoint,
  type DmRpcMethodName,
  type dmRpcParams,
  type InboxRpcMethodName,
  type inboxRpcParams,
} from "../../contract";
import type {
  ChannelCursor,
  ChannelWireFrame,
} from "../../domain/value-objects/channelSyncProtocol";
import type {
  DmMembersFrame,
  DmReadFrame,
  DmTypingFrame,
} from "../../domain/value-objects/dmProtocol";
import { socialContractClient } from "./contractHttp";

const BEARER_PROTOCOL = "sigla.bearer";
const RECONNECT = { baseMs: 1000, maxMs: 30_000 } as const;
const RPC_TIMEOUT_MS = 15_000;

/** 只描述用到的 `WebSocket` 能力（浏览器 / RN / 测试替身都满足）。 */
export interface SocialWebSocket {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SocialClientOptions {
  /** API 根（`https://api.testnet.sigla.pro`），每次请求现读。 */
  readonly origin: () => string;
  /** 当前 users 会话的 access token；null = 未登录（请求不发、连接不建）。 */
  readonly readAccessToken: () => Promise<string | null>;
  /** HTTP 401：交给壳的会话收口（刷新一次 / 清会话）。 */
  readonly onUnauthorized?: () => void;
  readonly fetch?: typeof fetch;
  readonly createWebSocket?: (url: string, protocols: string[]) => SocialWebSocket;
}

export class SocialHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "SocialHttpError";
    this.status = status;
    this.code = code;
  }
}

const OPEN = 1;

function wsOrigin(origin: string): string {
  return origin.replace(/^http/, "ws").replace(/\/$/, "");
}

/**
 * 一条会自动重连的 WS：`url()` 每次连接现算（带最新游标）。`onFrame` 收解析后的 JSON；关闭函数停止重连。
 */
function reconnectingSocket(
  options: SocialClientOptions,
  url: () => string,
  handlers: {
    readonly onFrame: (frame: Record<string, unknown>) => void;
    readonly onConnected: (connected: boolean) => void;
  },
): { readonly close: () => void; readonly current: () => SocialWebSocket | null } {
  const create =
    options.createWebSocket ??
    ((target: string, protocols: string[]) =>
      new WebSocket(target, protocols) as unknown as SocialWebSocket);
  let stopped = false;
  let socket: SocialWebSocket | null = null;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = () => {
    if (stopped) return;
    const delay = Math.min(RECONNECT.maxMs, RECONNECT.baseMs * 2 ** attempts);
    attempts += 1;
    timer = setTimeout(() => void connect(), delay);
  };

  const connect = async () => {
    timer = null;
    if (stopped) return;
    let token: string | null;
    try {
      token = await options.readAccessToken();
    } catch {
      token = null;
    }
    if (stopped) return;
    if (token === null) return schedule();
    const next = create(`${wsOrigin(options.origin())}${url()}`, [BEARER_PROTOCOL, token]);
    socket = next;
    next.onopen = () => {
      attempts = 0;
      handlers.onConnected(true);
    };
    next.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        handlers.onFrame(JSON.parse(event.data) as Record<string, unknown>);
      } catch {
        // 坏帧丢弃。
      }
    };
    next.onerror = () => undefined;
    next.onclose = () => {
      if (socket !== next) return;
      socket = null;
      handlers.onConnected(false);
      schedule();
    };
  };

  void connect();
  return {
    close: () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      const open = socket;
      socket = null;
      if (open !== null) {
        open.onclose = null;
        open.close();
        handlers.onConnected(false);
      }
    },
    current: () => (socket?.readyState === OPEN ? socket : null),
  };
}

interface PendingRpc {
  /** 按方法的结果 schema 宽松解析 `result`（不合契约 → 抛，调用方拿到拒绝）。 */
  readonly parse: (result: unknown) => unknown;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function conversationTransport(options: SocialClientOptions): DmConversationTransport {
  const live = new Map<
    string,
    { readonly current: () => SocialWebSocket | null; readonly pending: Map<string, PendingRpc> }
  >();
  // 临时帧（已读回执 / 正在输入）不进 conversation store：这里缓存最新状态，订阅者立刻回放再收增量。
  const presence = new Map<
    string,
    {
      read: DmReadFrame | null;
      members: DmMembersFrame | null;
      readonly typing: Map<string, DmTypingFrame>;
      readonly listeners: Set<DmPresenceListener>;
    }
  >();
  const presenceOf = (channelId: string) => {
    const existing = presence.get(channelId);
    if (existing !== undefined) return existing;
    const created = {
      read: null,
      members: null,
      typing: new Map<string, DmTypingFrame>(),
      listeners: new Set<DmPresenceListener>(),
    };
    presence.set(channelId, created);
    return created;
  };
  let rpcCounter = 0;

  const rpc = <M extends DmRpcMethodName>(
    channelId: string,
    method: M,
    params: DeepReadonly<z.input<(typeof dmRpcParams)[M]>>,
  ): Promise<z.output<(typeof dmRpcResults)[M]>> => {
    const connection = live.get(channelId);
    const socket = connection?.current() ?? null;
    if (!connection || socket === null) return Promise.reject(new DmOfflineError());
    rpcCounter += 1;
    const id = `c${rpcCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        connection.pending.delete(id);
        reject(new DmOfflineError());
      }, RPC_TIMEOUT_MS);
      connection.pending.set(id, {
        parse: (result) => dmRpcResults[method].parse(result),
        resolve: resolve as (result: unknown) => void,
        reject,
        timer,
      });
      socket.send(JSON.stringify({ type: DM_RPC_FRAME, id, method, params }));
    });
  };

  return {
    open: (channelId, since, sink: ChannelSyncSink) => {
      // 已收到的游标：重连时据此只补差（ADR-0235 握手）。
      let cursor: ChannelCursor | null = since;
      let lastSeq = 0;
      const pending = new Map<string, PendingRpc>();
      const rejectAll = () => {
        for (const [id, call] of pending) {
          clearTimeout(call.timer);
          call.reject(new DmOfflineError());
          pending.delete(id);
        }
      };
      const track = (frame: ChannelWireFrame) => {
        if (frame.type === CHANNEL_SYNC_FRAME && frame.mode === "reset") {
          lastSeq = 0;
          cursor = null;
        }
        for (const message of frame.messages)
          if (message.seq >= lastSeq) {
            lastSeq = message.seq;
            cursor = { lastMessageId: message.id, version: frame.version };
          }
        if (cursor !== null) cursor = { ...cursor, version: frame.version };
      };
      const socket = reconnectingSocket(
        options,
        () =>
          dmSocketPath(channelId) +
          (cursor ? `?since=${cursor.lastMessageId}.${cursor.version}` : ""),
        {
          onFrame: (raw) => {
            // 按 `type` 选契约里的帧 schema 宽松解析；不合契约 / 不认识的帧丢掉。
            switch (raw["type"]) {
              case DM_RPC_RESULT_FRAME: {
                const frame = dmRpcResultFrameSchema.safeParse(raw);
                if (!frame.success) return;
                const call = pending.get(frame.data.id);
                if (!call) return;
                pending.delete(frame.data.id);
                clearTimeout(call.timer);
                if (!frame.data.ok) return call.reject(new DmRpcFailure(frame.data.error));
                try {
                  call.resolve(call.parse(frame.data.result));
                } catch (error) {
                  call.reject(error instanceof Error ? error : new DmRpcFailure("INTERNAL_ERROR"));
                }
                return;
              }
              case DM_MEMBERS_FRAME: {
                const frame = dmMembersFrameSchema.safeParse(raw);
                if (!frame.success) return;
                const state = presenceOf(channelId);
                state.members = frame.data;
                for (const listener of state.listeners) listener.onMembers(frame.data);
                return;
              }
              case DM_READ_FRAME: {
                const frame = dmReadFrameSchema.safeParse(raw);
                if (!frame.success) return;
                const state = presenceOf(channelId);
                state.read = frame.data;
                for (const listener of state.listeners) listener.onRead(frame.data);
                return;
              }
              case DM_TYPING_FRAME: {
                const frame = dmTypingFrameSchema.safeParse(raw);
                if (!frame.success) return;
                const state = presenceOf(channelId);
                if (frame.data.typing && frame.data.expiresAt !== null)
                  state.typing.set(frame.data.userId, frame.data);
                else state.typing.delete(frame.data.userId);
                for (const listener of state.listeners) listener.onTyping(frame.data);
                return;
              }
              case CHANNEL_SYNC_FRAME:
              case CHANNEL_DELTA_FRAME: {
                const frame = (
                  raw["type"] === CHANNEL_SYNC_FRAME
                    ? channelSyncFrameSchema
                    : channelDeltaFrameSchema
                ).safeParse(raw);
                if (!frame.success) return;
                track(frame.data);
                sink.onFrame(frame.data);
                return;
              }
              default:
                return;
            }
          },
          onConnected: (connected) => {
            if (!connected) rejectAll();
            sink.onConnected(connected);
          },
        },
      );
      live.set(channelId, { current: socket.current, pending });
      return () => {
        socket.close();
        rejectAll();
        if (live.get(channelId)?.pending === pending) live.delete(channelId);
      };
    },
    send: async (channelId, params) => (await rpc(channelId, "send", params)).message,
    edit: async (channelId, params) => (await rpc(channelId, "edit", params)).message,
    unsend: async (channelId, params) => (await rpc(channelId, "unsend", params)).message,
    react: async (channelId, params) => (await rpc(channelId, "react", params)).message,
    loadOlder: async (channelId, beforeSeq, limit) => {
      try {
        return await rpc(channelId, "loadOlder", { beforeSeq, limit });
      } catch (error) {
        if (error instanceof DmRpcFailure && error.code === "CURSOR_LOST") return null;
        throw error;
      }
    },
    markRead: async (channelId, seq) => {
      await rpc(channelId, "markRead", { seq });
    },
    observe: (channelId, listener) => {
      const state = presenceOf(channelId);
      state.listeners.add(listener);
      if (state.members !== null) listener.onMembers(state.members);
      if (state.read !== null) listener.onRead(state.read);
      const now = Date.now();
      for (const frame of state.typing.values())
        if (frame.expiresAt !== null && Date.parse(frame.expiresAt) > now) listener.onTyping(frame);
      return () => {
        state.listeners.delete(listener);
      };
    },
    setTyping: async (channelId, typing) => {
      await rpc(channelId, "typing", { typing });
    },
    respondToRequest: async (channelId, action) => {
      await rpc(channelId, action === "accept" ? "acceptRequest" : "deleteRequest", {});
    },
  };
}

function inboxTransport(options: SocialClientOptions): InboxTransport {
  return {
    open: (since, sink): InboxConnection => {
      let rpcCounter = 0;
      const pending = new Map<string, PendingRpc>();
      const rejectAll = () => {
        for (const [id, call] of pending) {
          clearTimeout(call.timer);
          call.reject(new DmOfflineError());
          pending.delete(id);
        }
      };
      const socket = reconnectingSocket(
        options,
        () => {
          const rev = since();
          return INBOX_SOCKET_PATH + (rev === null ? "" : `?rev=${rev}`);
        },
        {
          onFrame: (raw) => {
            if (raw["type"] === INBOX_RPC_RESULT_FRAME) {
              const frame = inboxRpcResultFrameSchema.safeParse(raw);
              if (!frame.success) return;
              const call = pending.get(frame.data.id);
              if (!call) return;
              pending.delete(frame.data.id);
              clearTimeout(call.timer);
              if (!frame.data.ok) return call.reject(new InboxRpcFailure(frame.data.error));
              try {
                call.resolve(call.parse(frame.data.result));
              } catch (error) {
                call.reject(error instanceof Error ? error : new InboxRpcFailure("INTERNAL_ERROR"));
              }
              return;
            }
            if (raw["type"] === INBOX_SYNC_FRAME || raw["type"] === INBOX_DELTA_FRAME) {
              const frame = (
                raw["type"] === INBOX_SYNC_FRAME ? inboxSyncFrameSchema : inboxDeltaFrameSchema
              ).safeParse(raw);
              if (frame.success) sink.onFrame(frame.data);
            }
          },
          onConnected: (connected) => {
            if (!connected) rejectAll();
            sink.onConnected(connected);
          },
        },
      );
      return {
        close: socket.close,
        request: <M extends InboxRpcMethodName>(
          method: M,
          params: DeepReadonly<z.input<(typeof inboxRpcParams)[M]>>,
        ): Promise<z.output<(typeof inboxRpcResults)[M]>> => {
          const live = socket.current();
          if (live === null) return Promise.reject(new DmOfflineError());
          rpcCounter += 1;
          const id = `i${rpcCounter}`;
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              pending.delete(id);
              reject(new DmOfflineError());
            }, RPC_TIMEOUT_MS);
            pending.set(id, {
              parse: (result) => inboxRpcResults[method].parse(result),
              resolve: resolve as (result: unknown) => void,
              reject,
              timer,
            });
            live.send(JSON.stringify({ type: INBOX_RPC_FRAME, id, method, params }));
          });
        },
      };
    },
  };
}

/**
 * 私信图片（SIGLA-2144）：上传走当前会话 Bearer 的 POST；读取在 web 侧 fetch 成 blob URL（`<img>` 带不了头），
 * 原生侧直接给 expo-image `uri + headers`（它支持请求头）。两条路都不暴露对象 key。
 */
function mediaPort(options: SocialClientOptions): DmMediaPort {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const base = () => options.origin().replace(/\/$/, "");
  const credential = async () => {
    const token = await options.readAccessToken();
    if (token === null) throw new SocialHttpError(401, "SESSION_INVALID");
    return token;
  };
  const mediaUrl = (channelId: string, messageId: string, position: number, variant: string) =>
    `${base()}${dmMediaPath(channelId, messageId, position)}?variant=${variant}`;

  return {
    upload: async (channelId, input) => {
      const token = await credential();
      const query = new URLSearchParams();
      if (input.width !== null) query.set("width", String(input.width));
      if (input.height !== null) query.set("height", String(input.height));
      const qs = query.toString();
      const response = await doFetch(
        `${base()}${dmMediaUploadPath(channelId)}${qs === "" ? "" : `?${qs}`}`,
        {
          method: "POST",
          body: input.blob,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": input.mime,
          },
        },
      );
      if (response.status === 401) options.onUnauthorized?.();
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new SocialHttpError(response.status, body.error ?? "INTERNAL_ERROR");
      }
      return dmMediaUploadResponseSchema.parse(await response.json());
    },
    source: async (channelId, messageId, position, variant): Promise<DmMediaSource> => {
      const url = mediaUrl(channelId, messageId, position, variant);
      const token = await credential();
      // RN 的 `URL.createObjectURL` 存在但会抛「Cannot create URL for blob」：以有没有 DOM 判浏览器。
      const createObjectURL = (
        globalThis.URL as unknown as { createObjectURL?: (blob: Blob) => string }
      ).createObjectURL;
      const browserBlob = typeof document !== "undefined" && typeof createObjectURL === "function";
      if (!browserBlob) {
        return { uri: url, headers: { Authorization: `Bearer ${token}` } };
      }
      const response = await doFetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (response.status === 401) options.onUnauthorized?.();
      if (!response.ok) throw new SocialHttpError(response.status, "MEDIA_NOT_FOUND");
      const uri = createObjectURL.call(globalThis.URL, await response.blob());
      return {
        uri,
        headers: {},
        release: () => {
          (
            globalThis.URL as unknown as { revokeObjectURL?: (value: string) => void }
          ).revokeObjectURL?.(uri);
        },
      };
    },
  };
}

const DM_ENDPOINTS = {
  availability: dmAvailabilityEndpoint,
  open: dmOpenEndpoint,
  settings: socialSettingsEndpoint,
  updateSettings: updateSocialSettingsEndpoint,
  terms: dmTermsEndpoint,
  acceptTerms: acceptDmTermsEndpoint,
  reportMessage: reportDmMessageEndpoint,
  reportUser: reportDmUserEndpoint,
  blocks: myBlocksEndpoint,
} as const;

function httpPort(options: SocialClientOptions): DmHttpPort {
  const api = socialContractClient(options, DM_ENDPOINTS, {
    anonymous: false,
    toError: (status, code) => new SocialHttpError(status, code),
  });
  return {
    availability: async (peerId) => (await api().availability({ peer: peerId })).mode,
    open: async (peerId) => {
      try {
        return await api().open({ peer: peerId });
      } catch (error) {
        // 门槛 / 额度：用错误码说清原因（SIGLA-2138）；403 DM_UNAVAILABLE / 404 对方不存在：
        // 同一个领域结果，不区分原因。
        if (error instanceof SocialHttpError) {
          if (error.code === "DM_REQUEST_GATE") throw new DmRequestBlockedError("gate");
          if (error.code === "DM_REQUEST_LIMIT") throw new DmRequestBlockedError("quota");
          if (error.code === "DM_TERMS_REQUIRED") throw new DmTermsRequiredError();
          if (error.status === 403 || error.status === 404) throw new DmUnavailableError();
        }
        throw error;
      }
    },
    settings: () => api().settings(),
    updateSettings: (update) => api().updateSettings(update),
    terms: () => api().terms(),
    acceptTerms: () => api().acceptTerms(),
    reportMessage: (channelId, messageId, reason, detail) =>
      api().reportMessage({
        conversationId: channelId,
        messageId,
        reason,
        ...(detail === undefined ? {} : { detail }),
      }),
    reportUser: (targetUserId, reason, detail) =>
      api().reportUser({
        userId: targetUserId,
        reason,
        ...(detail === undefined ? {} : { detail }),
      }),
    blockedIds: async () => (await api().blocks()).userIds,
  };
}

export function createSocialDmClient(options: SocialClientOptions): SocialDmClient {
  return {
    http: httpPort(options),
    conversations: conversationTransport(options),
    inbox: inboxTransport(options),
    media: mediaPort(options),
  };
}

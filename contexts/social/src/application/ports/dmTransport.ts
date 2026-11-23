// 私信客户端的传输端口（ADR-0252 §16 / §19）：headless 只认这些面，不认识 WS / fetch。线上实现在
// `infrastructure/client/socialClient`，`/testing` 门的内存假会话实现同一组端口，契约测试跑在它上面。
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import type { InboxRpcMethodName, inboxRpcParams, inboxRpcResults } from "../../contract";
import type { DmEntryMode } from "../../domain/dm/dmEligibility";
import type { DmImageMime } from "../../domain/dm/dmMedia";
import type { ReportReason } from "../../domain/social.types";
import type { SocialSettingsView } from "../../domain/socialSettings";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type {
  DmEditParams,
  DmEphemeralFrame,
  DmMembersFrame,
  DmOpenResponse,
  DmReactParams,
  DmReadFrame,
  DmRpcError,
  DmSendParams,
  DmTypingFrame,
  DmUnsendParams,
  InboxRpcError,
  InboxWireFrame,
} from "../../domain/value-objects/dmProtocol";
import type { SocialSettingsUpdate } from "../settings/socialSettings";
import type { ChannelSyncTransport } from "./channelSyncTransport";

/** RPC 被服务端拒绝（带错误码）；连接断开 / 未连上用 `DmOfflineError`。 */
export class DmRpcFailure extends Error {
  readonly code: DmRpcError;

  constructor(code: DmRpcError) {
    super(code);
    this.name = "DmRpcFailure";
    this.code = code;
  }
}

/** open 被拒（不能私信这个人；不区分原因，不泄露屏蔽）。 */
export class DmUnavailableError extends Error {
  constructor() {
    super("DM_UNAVAILABLE");
    this.name = "DmUnavailableError";
  }
}

/**
 * open 因「发请求门槛未满」或「今日额度用尽」被拒（SIGLA-2138）。与 `DmUnavailableError` 分开：
 * 这两条要对发送者说明白（等一天 / 先交易），不是「这个人不能聊」。
 */
export class DmRequestBlockedError extends Error {
  readonly reason: "gate" | "quota";

  constructor(reason: "gate" | "quota") {
    super(reason === "gate" ? "DM_REQUEST_GATE" : "DM_REQUEST_LIMIT");
    this.name = "DmRequestBlockedError";
    this.reason = reason;
  }
}

/** 首次使用私信前未同意社区规则（SIGLA-2147）：两壳先弹同意页，同意后重试 open。 */
export class DmTermsRequiredError extends Error {
  constructor() {
    super("DM_TERMS_REQUIRED");
    this.name = "DmTermsRequiredError";
  }
}

export class DmOfflineError extends Error {
  constructor() {
    super("DM_OFFLINE");
    this.name = "DmOfflineError";
  }
}

/** 收件箱列表操作被服务端拒绝（如置顶已满 5 个）；连接断开 / 未连上用 `DmOfflineError`。 */
export class InboxRpcFailure extends Error {
  readonly code: InboxRpcError;

  constructor(code: InboxRpcError) {
    super(code);
    this.name = "InboxRpcFailure";
    this.code = code;
  }
}

/** 置顶已满 5 个（壳层只消费这个判定，不读错误对象的内部形状）。 */
export function isInboxPinLimitError(error: unknown): boolean {
  return error instanceof InboxRpcFailure && error.code === "PIN_LIMIT";
}

/** 会话 WS：同步帧 + 发送 / 已读 / 翻页 RPC + 临时帧（已读回执 / 正在输入）。断线自动重连，重连时带上已收到的游标。 */
export interface DmConversationTransport extends ChannelSyncTransport {
  /** 发一条纯文本，服务端写入后回这条消息（ack）。未连上 → `DmOfflineError`。 */
  readonly send: (channelId: string, params: DmSendParams) => Promise<ChannelMessageView>;
  /**
   * 编辑自己 15 分钟内的一条（SIGLA-2139）。服务端判定时限 / 归属 → `DmRpcFailure`
   *（`EDIT_WINDOW_CLOSED` / `NOT_SENDER` / `MESSAGE_NOT_FOUND`）；回被修改的这条。
   */
  readonly edit: (channelId: string, params: DmEditParams) => Promise<ChannelMessageView>;
  /** 撤回自己 15 分钟内的一条（SIGLA-2139）；回墓碑（`body` / `cardPayloadJson` 为 null）。 */
  readonly unsend: (channelId: string, params: DmUnsendParams) => Promise<ChannelMessageView>;
  /** 加 / 取消一条表情（SIGLA-2139）；回这条消息的最新投影（含全部表情）。 */
  readonly react: (channelId: string, params: DmReactParams) => Promise<ChannelMessageView>;
  /**
   * 订阅会话的临时帧（SIGLA-2136）：已读回执与正在输入只走这条 WS，不落库。
   * 订阅时立刻回放当前已知状态（读位置 + 未过期的输入态），之后每次变化各回调一次。返回退订。
   */
  readonly observe: (channelId: string, listener: DmPresenceListener) => () => void;
  /** 广播本成员的输入态（全量替换；服务端 TTL 30 秒）。未连上 → `DmOfflineError`。 */
  readonly setTyping: (channelId: string, typing: boolean) => Promise<void>;
  /**
   * 收件人处理消息请求（SIGLA-2137）：accept = 接受（进收件箱，对方不再受一条限制）；delete = 删除（会话对我隐藏）。
   * 会话对我不是请求 → `DmRpcFailure("NOT_REQUEST")`；未连上 → `DmOfflineError`。
   */
  readonly respondToRequest: (channelId: string, action: DmRequestAction) => Promise<void>;
}

export type DmRequestAction = "accept" | "delete";

/** 会话临时帧的消费面（headless 只用它，不认识 WS）。 */
export interface DmPresenceListener {
  readonly onRead: (frame: DmReadFrame) => void;
  readonly onTyping: (frame: DmTypingFrame) => void;
  /** 双方成员状态（消息请求，SIGLA-2137）：订阅时回放最新一帧，之后每次变化一次。 */
  readonly onMembers: (frame: DmMembersFrame) => void;
}

export type DmPresenceFrame = DmEphemeralFrame;

export interface InboxSyncSink {
  readonly onFrame: (frame: InboxWireFrame) => void;
  readonly onConnected: (connected: boolean) => void;
}

/** 一条已建立的收件箱连接：关闭 + 列表操作 RPC（置顶 / 静音 / 清空记录，SIGLA-2140）。 */
export interface InboxConnection {
  readonly close: () => void;
  /** 收件箱 WS RPC：入参与结果形状按方法取自契约（`inboxRpcParams` / `inboxRpcResults`）。 */
  readonly request: <M extends InboxRpcMethodName>(
    method: M,
    params: DeepReadonly<z.input<(typeof inboxRpcParams)[M]>>,
  ) => Promise<z.output<(typeof inboxRpcResults)[M]>>;
}

/** 收件箱 WS：每次（重）连都现读游标（先订阅再快照再回放由服务端保证）。 */
export interface InboxTransport {
  readonly open: (since: () => number | null, sink: InboxSyncSink) => InboxConnection;
}

export interface DmTermsState {
  readonly accepted: boolean;
  readonly acceptedAt: string | null;
}

export interface DmHttpPort {
  readonly availability: (peerId: string) => Promise<DmEntryMode>;
  readonly open: (peerId: string) => Promise<DmOpenResponse>;
  /** 社交设置（当前只用已读回执开关，SIGLA-2136）。 */
  readonly settings: () => Promise<SocialSettingsView>;
  readonly updateSettings: (update: SocialSettingsUpdate) => Promise<SocialSettingsView>;
  /** 社区规则同意状态 / 同意一次（App Store 1.2，SIGLA-2147）。 */
  readonly terms: () => Promise<DmTermsState>;
  readonly acceptTerms: () => Promise<DmTermsState>;
  /** 举报一条消息（SIGLA-2147）：证据快照在服务端冻结，对方撤回也保留。 */
  readonly reportMessage: (
    channelId: string,
    messageId: string,
    reason: ReportReason,
    detail?: string,
  ) => Promise<{ readonly reportId: string; readonly status: string }>;
  /** 举报一个账户（SIGLA-2148）：目标是 `targetUserId`，用于私信头部菜单 Report @handle…。 */
  readonly reportUser: (
    targetUserId: string,
    reason: ReportReason,
    detail?: string,
  ) => Promise<{ readonly reportId: string; readonly status: string }>;
  /** 我的屏蔽列表（SIGLA-2306）：群消息折叠与设置页读面只用 ID。 */
  readonly blockedIds: () => Promise<readonly string[]>;
}

/** 客户端看到的媒体源：`headers` 给原生图片组件（expo-image），web 直接拿到 blob URL。 */
export interface DmMediaSource {
  readonly uri: string;
  readonly headers: Readonly<Record<string, string>>;
  /** web 的 object URL 回收；原生无操作。 */
  readonly release?: () => void;
}

export interface DmImageUploadInput {
  readonly blob: Blob;
  readonly mime: DmImageMime;
  readonly width: number | null;
  readonly height: number | null;
}

/**
 * 私信图片（SIGLA-2144）：上传拿票据、按消息位置读源。读取始终带当前会话 Bearer；
 * Worker 侧再校验成员，非成员拿不到字节。
 */
export interface DmMediaPort {
  readonly upload: (channelId: string, input: DmImageUploadInput) => Promise<{ token: string }>;
  readonly source: (
    channelId: string,
    messageId: string,
    position: number,
    variant: "full" | "thumb",
  ) => Promise<DmMediaSource>;
}

/** 一个登录用户的私信客户端：三个端口共用同一份凭据来源。 */
export interface SocialDmClient {
  readonly http: DmHttpPort;
  readonly conversations: DmConversationTransport;
  readonly inbox: InboxTransport;
  readonly media: DmMediaPort;
}

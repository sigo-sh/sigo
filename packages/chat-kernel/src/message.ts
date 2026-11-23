// 统一消息视图（ADR-0365 §1 / §2）：bot 的 `UIMessage`、私信的 `ChannelMessageView`、群的 `GroupMessageView` 都由各自 context
// 投影成 `ChatMessageView`，界面层从此看不到任何 wire 类型。本文件只有形状，不含领域不变量。
import type { RichText } from "./richText";

export type ChatAuthorKind = "human" | "bot" | "system";

export interface ChatAuthor {
  readonly kind: ChatAuthorKind;
  readonly id: string;
  /** 来源给的角色（群：owner / moderator …）；没有 = 缺省。界面只当徽章文字的选择键，不据此判权限。 */
  readonly role?: string;
}

/** 一张图片附件；`localUri` 只给发送中的乐观消息做预览（服务端消息恒 null）。 */
export interface ChatAttachment {
  readonly position: number;
  readonly mime: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly localUri: string | null;
}

/**
 * 有序内容块：一条 bot 消息里文字与工具卡片会交替出现，所以不是「一个正文 + 一张卡」。
 * 卡片 `kind` 带所属 context 前缀（`social/position`、`bot/proposal`），渲染器由壳按 kind 注册进 `CardSlot`；
 * `payload` 由来源解释（坏载荷也照样给出 kind，渲染器自己画占位）。
 */
export type ChatContent =
  | { readonly type: "text"; readonly text: RichText }
  | { readonly type: "card"; readonly kind: string; readonly payload: unknown }
  | { readonly type: "attachments"; readonly items: readonly ChatAttachment[] };

/** 被引用的那一条：可能在还没加载的更早一页（`excerpt` = null，界面画占位）。 */
export interface ChatReplyRef {
  /** 目标消息 id；目标不在本地 = null。 */
  readonly id: string | null;
  readonly authorId: string;
  /** 纯文字摘录；目标已撤回 / 没加载到 = null。 */
  readonly excerpt: string | null;
  readonly removed: boolean;
}

/** 一条消息上的表情聚合（`mine` = 观看者加过）。 */
export interface ChatReaction {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
}

/**
 * 本设备上的呈现状态：`sending` 发送中、`failed` 发送失败（可重试）、`rejected` 服务端策略性拒收（终态，不可重试）、
 * `streaming` bot 在途生成、`sent` 已落服务端。
 */
export type ChatMessageStatus = "sending" | "failed" | "rejected" | "streaming" | "sent";

export interface ChatMessageView {
  readonly id: string;
  /** 来源内的序号（私信 / 群的 `seq`）；没有序号的来源（bot）与乐观消息 = null。 */
  readonly seq: number | null;
  readonly author: ChatAuthor;
  readonly content: readonly ChatContent[];
  readonly replyTo: ChatReplyRef | null;
  readonly reactions: readonly ChatReaction[];
  readonly status: ChatMessageStatus;
  /** `failed` / `rejected` 的原因码（来源定义，界面据此挑文案）；其余状态 = null。 */
  readonly statusReason: string | null;
  readonly edited: boolean;
  /** 已移除：`author` = 作者撤回 / 删除，`moderator` = 运营 / 群管处置。界面画墓碑，不画内容与表情。 */
  readonly removed: "author" | "moderator" | null;
  /**
   * 待审：`own` = 观看者自己的消息被标待审（内容照画，另显「审核中」）；`hidden` = 别人的待审消息，内容已折叠，界面画占位。
   */
  readonly underReview: "own" | "hidden" | null;
  readonly createdAt: string;
}

/** 消息里的纯文字（没有文字块 = null）。 */
export function chatTextOf(message: ChatMessageView): RichText | null {
  for (const block of message.content) if (block.type === "text") return block.text;
  return null;
}

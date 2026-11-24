// 统一聊天界面的结构类型：只重复「界面需要看到的形状」，业务对象按结构传入。
// 不含资产 / 行情语义；卡片由壳按 kind 注册渲染。
export type ChatAction =
  | "copy"
  | "reply"
  | "react"
  | "edit"
  | "remove"
  | "report"
  | "report-author"
  | "retry"
  | "discard"
  | "pin"
  | "moderate"
  | "save-skill";

export interface ChatReaction {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
}

export interface ChatAttachment {
  readonly position: number;
  readonly mime: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly localUri: string | null;
}

export interface ChatReplyRef {
  readonly id: string | null;
  readonly authorId: string;
  readonly excerpt: string | null;
  readonly removed: boolean;
}

export type MentionTarget =
  | { readonly kind: "user"; readonly id: string }
  | { readonly kind: "bot"; readonly id: string }
  | { readonly kind: "all" };

export type Entity =
  | {
      readonly kind: "mention";
      readonly start: number;
      readonly end: number;
      readonly target: MentionTarget;
      readonly self?: boolean;
    }
  | { readonly kind: "link"; readonly start: number; readonly end: number; readonly href: string }
  | {
      readonly kind: "skill";
      readonly start: number;
      readonly end: number;
      readonly skillId: string;
    };

export type RichInline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "entity"; readonly text: string; readonly entity: Entity };

export interface RichListItem {
  readonly marker: string | null;
  readonly inlines: readonly RichInline[];
}

export type RichBlock =
  | { readonly kind: "paragraph"; readonly inlines: readonly RichInline[] }
  | { readonly kind: "heading"; readonly inlines: readonly RichInline[] }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly RichListItem[] }
  | {
      readonly kind: "table";
      readonly align: readonly ("none" | "left" | "center" | "right")[];
      readonly header: readonly (readonly RichInline[])[];
      readonly rows: readonly (readonly (readonly RichInline[])[])[];
    };

export type RichText = readonly RichBlock[];

export interface ChatTimeMark {
  readonly messageId: string;
  readonly iso: string;
  readonly withDay: boolean;
}

// ── 消息视图：来源把 wire 类型投影成这个形状，界面不认任何 context 类型。
export type ChatAuthorKind = "human" | "bot" | "system";

export interface ChatAuthor {
  readonly kind: ChatAuthorKind;
  readonly id: string;
  /** 来源给的角色（owner / moderator …）；界面只当徽章文字的选择键，不据此判权限。 */
  readonly role?: string;
}

/**
 * 有序内容块：文字、卡片、附件会交替出现，所以不是「一个正文 + 一张卡」。
 * 卡片的 `payload` 由来源解释，渲染器自己画占位。
 */
export type ChatContent =
  | { readonly type: "text"; readonly text: RichText }
  | { readonly type: "card"; readonly kind: string; readonly payload: unknown }
  | { readonly type: "attachments"; readonly items: readonly ChatAttachment[] };

/**
 * 本设备上的呈现状态：`sending` 发送中、`failed` 发送失败（可重试）、
 * `rejected` 策略性拒收（终态）、`streaming` 在途生成、`sent` 已落服务端。
 */
export type ChatMessageStatus = "sending" | "failed" | "rejected" | "streaming" | "sent";

export interface ChatMessageView {
  readonly id: string;
  /** 来源内的序号；没有序号的来源与乐观消息 = null。 */
  readonly seq: number | null;
  readonly author: ChatAuthor;
  readonly content: readonly ChatContent[];
  readonly replyTo: ChatReplyRef | null;
  readonly reactions: readonly ChatReaction[];
  readonly status: ChatMessageStatus;
  readonly edited: boolean;
  /** 已移除：`author` = 作者撤回，`moderator` = 运营处置；界面画墓碑，不画内容与表情。 */
  readonly removed: "author" | "moderator" | null;
  /** 待审：`own` = 自己的内容照画并标审核中；`hidden` = 别人的内容折叠成占位。 */
  readonly underReview: "own" | "hidden" | null;
  readonly createdAt: string;
}

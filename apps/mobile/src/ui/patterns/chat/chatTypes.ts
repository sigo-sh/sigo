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

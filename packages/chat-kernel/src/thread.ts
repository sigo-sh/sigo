// 操作词表与会话模型接口（ADR-0365 §1）：本包只定义「有哪些词」与「界面向会话要什么」，不计算。
// 哪条消息能做哪个操作涉及编辑时限、群角色、请求状态等领域不变量，由各 context 的 `actionsOf` 计算；
// 投影与 `actionsOf` 是各 context 的纯函数（如 `contexts/social/src/application/dm/directChatView.ts`），
// 模型由各 context 的 headless hook 组装（私信：`useDirectConversation().thread`）。
// ADR-0365 §1 列的 `reply` 不单设方法：回复 = 带 `replyToId` 的 `send`。
import type { Entity } from "./entity";
import type { ChatMessageView } from "./message";

/**
 * 操作词表：`copy` 复制、`reply` 回复、`react` 表情回应、`edit` 编辑、`remove` 撤回 / 删除、`report` 举报消息、
 * `report-author` 举报作者、`retry` 重发失败消息、`discard` 删掉本地的未送达记录、`pin` 置顶、`moderate` 审核处置、
 * `save-skill` 存为技能。
 */
export const CHAT_ACTIONS = [
  "copy",
  "reply",
  "react",
  "edit",
  "remove",
  "report",
  "report-author",
  "retry",
  "discard",
  "pin",
  "moderate",
  "save-skill",
] as const;
export type ChatAction = (typeof CHAT_ACTIONS)[number];

/**
 * 菜单里会出现的操作：`retry` 走气泡下的状态行，不进菜单。
 * 词表归本包，两壳只按 `hasMenuActions` 决定画不画菜单入口。
 */
export const CHAT_MENU_ACTIONS: readonly ChatAction[] = CHAT_ACTIONS.filter(
  (action) => action !== "retry",
);

export function hasMenuActions(actions: readonly ChatAction[]): boolean {
  return actions.some((action) => CHAT_MENU_ACTIONS.includes(action));
}

/** 同 `@sigla/conversation-store` 的同步态（结构相同，本包不依赖它）。 */
export type ChatSyncState = "hydrating" | "syncing" | "synced";

/** 未读规则（结构同 conversation-store 的 `ConversationUnreadRule<ChatMessageView, B>`，列表据此画未读分界）。 */
export interface ChatUnreadRule<B> {
  readonly isInbound: (message: ChatMessageView) => boolean;
  readonly isUnread: (message: ChatMessageView, readBoundary: B | null) => boolean;
}

/**
 * 带 seq 的未读规则通用形：`isInbound` 由来源给（谁算「别人发的」），未读 = 入站且 seq 大于阅读边界；
 * 乐观消息（无 seq）恒不算。社交的私信 / 群频道只传各自的入站回调。
 */
export function chatSeqUnreadRuleFor(
  isInbound: (message: ChatMessageView) => boolean,
): ChatUnreadRule<number> {
  return {
    isInbound,
    isUnread: (message, readBoundary) =>
      isInbound(message) && (message.seq ?? 0) > (readBoundary ?? 0),
  };
}

/** 要发出的一条：正文 + entities（输入框产出）+ 引用目标 + 来源自定义的附件票据。 */
export interface ChatDraft<A = never> {
  readonly text: string;
  readonly entities?: readonly Entity[];
  /** 回复 = 带引用目标的发送。 */
  readonly replyToId?: string | null;
  readonly attachments?: readonly A[];
}

/** 写操作的结果：成功 null，失败回来源的错误码（界面据此挑文案）。 */
export type ChatOpResult = string | null;

/**
 * 界面向一条会话要的全部东西。`B` = 未读分界的形状（社交 `seq`、bot ISO 串），`A` = 附件票据。
 * 写操作按消息 id 寻址（不暴露 `seq` 之类的来源细节）。
 */
export interface ChatThreadModel<B = unknown, A = never> {
  readonly items: readonly ChatMessageView[];
  readonly syncState: ChatSyncState;
  /** 已同步且确实一条都没有（同步完成前恒 false，不能据此画空态）。 */
  readonly isEmpty: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly readBoundary: B | null;
  readonly unreadRule: ChatUnreadRule<B>;
  readonly loadOlder: () => void;
  /** 这条消息此刻能做哪些操作（来源按领域不变量算；界面只按结果显示入口）。 */
  readonly actionsOf: (message: ChatMessageView) => readonly ChatAction[];
  /** 入队并发送；不能发（空白 / 未就绪 / 锁住）返回 false。 */
  readonly send: (draft: ChatDraft<A>) => boolean;
  /** 加 / 取消一个表情（观看者加过 → 取消）。 */
  readonly react: (messageId: string, emoji: string) => Promise<ChatOpResult>;
  /** 原地改一条：与 `send` 同一份草稿形状，正文里的 mention / cashtag 随区间一起带过去（SIG-255）。 */
  readonly edit: (messageId: string, draft: ChatDraft<A>) => Promise<ChatOpResult>;
  readonly remove: (messageId: string) => Promise<ChatOpResult>;
  readonly retry: (messageId: string) => void;
  readonly discard: (messageId: string) => void;
}

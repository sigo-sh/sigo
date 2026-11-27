// Gallery 固定数据：不连 core、不连网，时间钉在同一时刻，截图每次一致。
import type {
  ChatMessageView,
  ChatReaction,
  ChatReplyRef,
  ChatTimeMark,
  RichBlock,
  TriggerPickerOption,
} from "../../ui/index.ts";

/** 「现在」：2026-11-27 10:30（UTC+8）。日期分隔条、相对时间都按它算。 */
export const FIXED_NOW = Date.parse("2026-11-27T02:30:00.000Z");

export const noop = (): void => undefined;

export const SPACE_NAMES = ["herdbeat", "sigo-web", "relay", "notes"] as const;

/** 主角 Space：标题、行、卡片都用它。 */
export const SPACE = SPACE_NAMES[0];

/** 终端按键条的键名（原文保留）。 */
export const KEY_LABELS = ["esc", "ctrl", "tab"] as const;

export const FILTER_OPTIONS = [
  { value: "all", label: "全部" },
  { value: "attention", label: "等你处理" },
  { value: "active", label: "进行中" },
  { value: "done", label: "已完成" },
] as const;

export type FilterValue = (typeof FILTER_OPTIONS)[number]["value"];

export const MENU_OPTIONS = [
  { value: "recent", label: "最近活动" },
  { value: "name", label: "名称" },
  { value: "status", label: "状态" },
] as const;

export type MenuValue = (typeof MENU_OPTIONS)[number]["value"];

export const QR_VALUE = "sigo://add-device?code=GALLERY-FIXTURE-0001";

export const REQUEST_TEXT = "claude 想运行 pnpm check，需要你批准。";

const paragraph = (text: string): RichBlock => ({
  kind: "paragraph",
  inlines: [{ kind: "text", text }],
});

export const RICH_TEXT: readonly RichBlock[] = [
  { kind: "heading", inlines: [{ kind: "text", text: "本轮改动" }] },
  {
    kind: "paragraph",
    inlines: [
      { kind: "text", text: "已经把 " },
      { kind: "bold", text: "Gallery" },
      { kind: "text", text: " 接到开发构建，详情见 " },
      {
        kind: "entity",
        text: "设计稿索引",
        entity: { kind: "link", start: 0, end: 5, href: "https://example.com/design" },
      },
      { kind: "text", text: "。" },
    ],
  },
  {
    kind: "list",
    ordered: true,
    items: [
      { marker: "1", inlines: [{ kind: "text", text: "组件 × 状态" }] },
      { marker: "2", inlines: [{ kind: "text", text: "深浅两套主题" }] },
    ],
  },
  {
    kind: "table",
    align: ["left", "right"],
    header: [[{ kind: "text", text: "平台" }], [{ kind: "text", text: "状态" }]],
    rows: [
      [[{ kind: "text", text: "iOS" }], [{ kind: "text", text: "已验" }]],
      [[{ kind: "text", text: "Android" }], [{ kind: "text", text: "未验" }]],
    ],
  },
];

export const REACTIONS: readonly ChatReaction[] = [
  { emoji: "👍", count: 3, mine: true },
  { emoji: "🎉", count: 1, mine: false },
];

export const REPLY_REF: ChatReplyRef = {
  id: "m-1",
  authorId: "claude",
  excerpt: "需要你批准 pnpm check。",
  removed: false,
};

export const REMOVED_REPLY_REF: ChatReplyRef = {
  id: null,
  authorId: "claude",
  excerpt: null,
  removed: true,
};

export const TIME_MARK_TODAY: ChatTimeMark = {
  messageId: "m-1",
  iso: "2026-11-27T01:05:00.000Z",
  withDay: false,
};

export const TIME_MARK_EARLIER: ChatTimeMark = {
  messageId: "m-0",
  iso: "2026-11-20T09:00:00.000Z",
  withDay: true,
};

function message(overrides: Partial<ChatMessageView> & Pick<ChatMessageView, "id">) {
  const base: ChatMessageView = {
    id: overrides.id,
    seq: 1,
    author: { kind: "bot", id: "claude" },
    content: [{ type: "text", text: [paragraph("测试已经全部通过。")] }],
    replyTo: null,
    reactions: [],
    status: "sent",
    edited: false,
    removed: null,
    underReview: null,
    createdAt: "2026-11-27T01:05:00.000Z",
  };
  return { ...base, ...overrides };
}

export const MESSAGES = {
  theirs: message({ id: "m-theirs", reactions: REACTIONS }),
  mine: message({
    id: "m-mine",
    author: { kind: "human", id: "me" },
    content: [{ type: "text", text: [paragraph("好的，继续推进。")] }],
    replyTo: REPLY_REF,
  }),
  rich: message({ id: "m-rich", content: [{ type: "text", text: RICH_TEXT }] }),
  sending: message({
    id: "m-sending",
    author: { kind: "human", id: "me" },
    status: "sending",
    content: [{ type: "text", text: [paragraph("发送中的消息。")] }],
  }),
  failed: message({
    id: "m-failed",
    author: { kind: "human", id: "me" },
    status: "failed",
    content: [{ type: "text", text: [paragraph("这条没发出去。")] }],
  }),
  streaming: message({ id: "m-streaming", status: "streaming", edited: true }),
  removed: message({ id: "m-removed", removed: "author" }),
  card: message({
    id: "m-card",
    content: [{ type: "card", kind: "request", payload: { text: REQUEST_TEXT } }],
  }),
} as const satisfies Record<string, ChatMessageView>;

export const TRIGGER_OPTIONS: readonly TriggerPickerOption[] = [
  { id: "claude", label: "claude", hint: "当前 agent", selected: true },
  { id: "codex", label: "codex", hint: "备用 agent" },
  { id: "shell", label: "shell", hint: "不可用", disabled: true, note: "core 离线" },
];

/** 对话视图（IOSChat 画板）的默认消息：文案取自画板。 */
export const CHAT_THREAD_ENTRIES = [
  { kind: "separator", id: "sep", label: "新对话", time: "10:12" },
  {
    kind: "user",
    id: "u1",
    text: "把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。",
  },
  {
    kind: "agent",
    id: "a1",
    spans: ["SIGO-22 已合入集成分支 ", { code: "5a993123" }, "，两路 review 并行中。"],
  },
  {
    kind: "tools",
    id: "tools",
    tools: [
      {
        id: "check",
        kind: "command",
        label: "pnpm check",
        summary: "412 passed · 0 failed",
        done: true,
      },
      { id: "read", kind: "file", label: "读取", summary: "acceptance.md" },
      { id: "think", kind: "thinking", label: "思考 · 12 秒" },
    ],
  },
  {
    kind: "agent",
    id: "a2",
    spans: [
      "四张子票都已完成。准备在 Multica 勾选 SIGO-13 验收；Android 只验到配对页，只读 / 接管 / 输入未在真机实测。",
    ],
  },
] as const;

/** 请求卡片（RequestCard 画板）：等了 4 分钟、还有 1 个在等你。 */
export const CHAT_REQUEST = {
  waitedSince: FIXED_NOW - 4 * 60_000,
  now: FIXED_NOW,
  question: "把它们记为「未验证项」并推进 done 吗？",
  others: 1,
} as const;

export const CHAT_REQUEST_OPTIONS = [
  { key: "1", text: "记为未验证，推进 done" },
  { key: "2", text: "先等我在 Android 上测完" },
  { key: "3", text: "其他回复…" },
] as const;

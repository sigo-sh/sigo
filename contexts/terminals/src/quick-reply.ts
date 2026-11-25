import { z } from "zod";

import { controlHolderSchema, type ControlHolder } from "./control-holder.ts";
import { AGENT_STATES, inboxRequestSchema, type AgentState, type InboxRequest } from "./inbox.ts";

// 快速回复（ADR-0007）：`inbox/preview` 看末尾几行，`inbox/reply` 核对请求仍有效后接管并发送。
// 可发的只有按键白名单与一段单行文本；过期时两个端点都返回同一份过期说明。

/** 快速回复能按的键：数字 1–9、回车、Esc。不做 TUI 选项语义推断。 */
export const QUICK_REPLY_KEYS = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "enter",
  "esc",
] as const;
export type QuickReplyKey = (typeof QUICK_REPLY_KEYS)[number];

/**
 * 文本按粘贴加回车发送；只收单行可见文字，控制字符一律拒绝，不能借文本夹带按键：
 * C0（含换行、Esc）、DEL、C1（含 U+009B CSI）、行 / 段分隔符 U+2028 / U+2029，
 * 以及会让终端里看到的文字与实际发送的不一致的 bidi 控制符。
 */
export const MAX_QUICK_REPLY_TEXT = 1000;

export type QuickReplyInput = { kind: "key"; key: QuickReplyKey } | { kind: "text"; text: string };

export const quickReplyInputSchema: z.ZodType<QuickReplyInput> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("key"), key: z.enum(QUICK_REPLY_KEYS) }),
  z.strictObject({
    kind: z.literal("text"),
    text: z
      .string()
      .min(1)
      .max(MAX_QUICK_REPLY_TEXT)
      // oxlint-disable-next-line no-control-regex -- 正是要拒绝 C0 / C1 控制字符、DEL、行分隔符与 bidi 控制符
      .regex(/^[^\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+$/)
      .refine((text) => text.trim().length > 0),
  }),
]);

export const inboxPreviewRequestSchema: z.ZodType<{ request: InboxRequest }> = z.object({
  request: inboxRequestSchema,
});

export const inboxReplyRequestSchema: z.ZodType<{
  request: InboxRequest;
  input: QuickReplyInput;
}> = z.object({ request: inboxRequestSchema, input: quickReplyInputSchema });

/** 终端现在的 agent 状态（过期页「agent 现在空闲」、回执里的最新状态）。 */
export interface InboxAgent {
  state: AgentState | null;
  title: string;
  /** 进入当前状态的时间。 */
  since: number | null;
}

/**
 * 经 Sigo 处理这项请求的一方：请求进入 blocked 之后，最近一次经 Sigo 接管或输入的设备与时间。
 * `input` 只在那次是快速回复时带上发了什么。Sigo 之外的输入（`hc attach` 等）无法归属，此时没有处理者。
 */
export interface InboxHandler {
  holder: ControlHolder;
  at: number;
  input: QuickReplyInput | null;
}

/** 请求已经不能再答复的几种情况。 */
export const STALE_REQUEST_STATUSES = [
  "handled",
  "superseded",
  "unverifiable",
  "terminal_unavailable",
] as const;
export type StaleRequestStatus = (typeof STALE_REQUEST_STATUSES)[number];

export interface StaleRequest {
  status: StaleRequestStatus;
  /** 终端已不在或从没上报时为 null。 */
  agent: InboxAgent | null;
  handler: InboxHandler | null;
}

export type InboxPreview =
  | { status: "current"; tail: string[]; agent: InboxAgent | null }
  | StaleRequest;

export type InboxReplyResult = { status: "sent"; agent: InboxAgent | null } | StaleRequest;

const text = z.string().max(64 * 1024);
const timestamp = z.number().int().nonnegative();

const inboxAgentSchema: z.ZodType<InboxAgent> = z.object({
  state: z.enum(AGENT_STATES).nullable(),
  title: text,
  since: timestamp.nullable(),
});

const inboxHandlerSchema: z.ZodType<InboxHandler> = z.object({
  holder: controlHolderSchema,
  at: timestamp,
  input: quickReplyInputSchema.nullable(),
});

const staleRequestSchema = z.object({
  status: z.enum(STALE_REQUEST_STATUSES),
  agent: inboxAgentSchema.nullable(),
  handler: inboxHandlerSchema.nullable(),
});

export const inboxPreviewSchema: z.ZodType<InboxPreview> = z.union([
  z.object({
    status: z.literal("current"),
    tail: z.array(text).max(64),
    agent: inboxAgentSchema.nullable(),
  }),
  staleRequestSchema,
]);

export const inboxReplyResultSchema: z.ZodType<InboxReplyResult> = z.union([
  z.object({ status: z.literal("sent"), agent: inboxAgentSchema.nullable() }),
  staleRequestSchema,
]);

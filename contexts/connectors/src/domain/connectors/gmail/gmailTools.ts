import { z } from "zod";

import {
  EMAIL_TEXT_PATTERN,
  emailText,
  patternText,
  serviceEnvelopeShape,
  structuredText,
  untrustedText,
} from "@sigla/agent-tooling";

// `gmail` 的 tool 契约（SIGLA-2402，ADR-0291 §3.6）：scope `gmail.readonly`（连接时）+ `gmail.compose`（开写时增量要），两个都是
// restricted，带发布闸。两个读、一个自有写（存草稿，追加型）、一个发出（发草稿，恒逐次确认、专用卡）。标签、归档、删除 v1 不做。
// 字段分级（ADR-0292 §2）：id、时间、系统标签、未读、DKIM / SPF 结果是 (a)；收发件地址按邮箱格式清洗后是 (b)；主题、摘要、正文、附件名
// 是 (c)。列表默认只回 (a)(b)（「今天有几封交易所来信」不污染），主题按需（`detail: "subjects"`），正文只在 `get_thread`。
// 写只发纯文本（`text/plain; charset=UTF-8`），不发 HTML：草稿里没有会被自动加载的外部资源（ADR-0292 §6 惰性）。
// 判官：https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/list ·
// https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get ·
// https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts

export const GMAIL_CONNECTOR_ID = "gmail";

export const GMAIL_TOOL_NAMES = {
  searchThreads: "gmail__search_threads",
  getThread: "gmail__get_thread",
  createDraft: "gmail__create_draft",
  sendDraft: "gmail__send_draft",
} as const;
export type GmailToolName = (typeof GMAIL_TOOL_NAMES)[keyof typeof GMAIL_TOOL_NAMES];

export const GMAIL_WRITE_TOOL_NAMES = [
  GMAIL_TOOL_NAMES.createDraft,
  GMAIL_TOOL_NAMES.sendDraft,
] as const;
export type GmailWriteToolName = (typeof GMAIL_WRITE_TOOL_NAMES)[number];
export type GmailReadToolName = Exclude<GmailToolName, GmailWriteToolName>;

export function isGmailTool(name: string): name is GmailToolName {
  return (Object.values(GMAIL_TOOL_NAMES) as string[]).includes(name);
}

export function isGmailWriteTool(name: string): name is GmailWriteToolName {
  return (GMAIL_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

export function isGmailReadTool(name: string): name is GmailReadToolName {
  return isGmailTool(name) && !isGmailWriteTool(name);
}

/** 连接时的只读 scope。 */
export const GMAIL_READ_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"] as const;
/** 开写（存草稿 / 发草稿）时增量要的 scope。 */
export const GMAIL_WRITE_SCOPES = ["https://www.googleapis.com/auth/gmail.compose"] as const;

/** Gmail 线程 / 消息 id（十六进制）、草稿 id（`r` 开头的数字或字母数字）。 */
export const GMAIL_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** 结果里只放系统标签（自定义标签名是所有者或过滤器起的，(c)，v1 不回）。 */
export const GMAIL_SYSTEM_LABELS = [
  "INBOX",
  "UNREAD",
  "STARRED",
  "IMPORTANT",
  "SENT",
  "DRAFT",
  "SPAM",
  "TRASH",
  "CATEGORY_PERSONAL",
  "CATEGORY_SOCIAL",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS",
] as const;
export type GmailSystemLabel = (typeof GMAIL_SYSTEM_LABELS)[number];

/** 收件人方面 Gmail 的 DKIM / SPF 判定（取 Gmail 自己加的 `Authentication-Results`）。 */
export const GMAIL_AUTH_RESULTS = ["pass", "fail", "none"] as const;
export type GmailAuthResult = (typeof GMAIL_AUTH_RESULTS)[number];

export const GMAIL_QUERY_MAX = 500;
/**
 * 一次搜索最多几个线程：每个线程要一次 metadata 请求，一次搜索 = 1 + max 个令牌，须放得进连接级令牌桶（缺省 burst 20，
 * `DEFAULT_CONNECTOR_RATE_LIMIT`），并给同桶的收件条件检查留余量。
 */
export const GMAIL_SEARCH_MAX = 15;
export const GMAIL_SUBJECT_MAX = 250;
/** 草稿正文上限：发出卡要能把全文给所有者看完。 */
export const GMAIL_BODY_MAX = 20_000;
/** 读一条消息正文的上限（进模型前另有单 tool 截断）。 */
export const GMAIL_READ_BODY_MAX = 8_000;
/** `get_thread` 只回最近这么多条消息。 */
export const GMAIL_THREAD_MESSAGES_MAX = 10;
export const GMAIL_RECIPIENTS_MAX = 20;
export const GMAIL_ATTACHMENT_NAME_MAX = 200;

const ThreadIdInput = z
  .string()
  .regex(GMAIL_ID_PATTERN, "threadId must be an id from gmail__search_threads")
  .describe("Thread id from gmail__search_threads.");

const Address = z
  .string()
  .trim()
  .regex(EMAIL_TEXT_PATTERN, "must be a plain email address like name@example.com");

const Recipients = z.array(Address).max(GMAIL_RECIPIENTS_MAX);

/** 主题：单行，不许控制字符（拼进 MIME 头，挡头注入）。 */
const Subject = z
  .string()
  .trim()
  .max(GMAIL_SUBJECT_MAX)
  // eslint-disable-next-line no-control-regex -- 拒绝所有控制字符（含 CR / LF）
  .regex(/^[^\u0000-\u001f\u007f]*$/, "subject must be a single line");

const Body = z.string().max(GMAIL_BODY_MAX);

// ── search_threads ───────────────────────────────────────────────────────────

export const SearchThreadsInputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .max(GMAIL_QUERY_MAX)
    .default("")
    .describe(
      'Gmail search query, same syntax as the Gmail search box, e.g. "from:binance.com newer_than:1d" or "is:unread in:inbox". Empty = latest threads.',
    ),
  max: z
    .int()
    .min(1)
    .max(GMAIL_SEARCH_MAX)
    .default(10)
    .describe(`How many threads (1–${GMAIL_SEARCH_MAX}).`),
  detail: z
    .enum(["metadata", "subjects"])
    .default("metadata")
    .describe(
      'Default "metadata": sender, date, labels and unread only. Pass "subjects" when the owner asks what the emails are about.',
    ),
});
export type SearchThreadsInput = z.output<typeof SearchThreadsInputSchema>;

export const SearchThreadsOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GMAIL_CONNECTOR_ID),
  threads: z.array(
    z.strictObject({
      threadId: patternText(GMAIL_ID_PATTERN),
      /** 最后一条消息的时间（ISO）。 */
      date: structuredText(),
      /** 最后一条消息的发件地址（(b)）。 */
      from: emailText(),
      messageCount: z.int().min(0),
      unread: z.boolean(),
      labels: z.array(z.enum(GMAIL_SYSTEM_LABELS)),
      /** 仅 `detail: subjects`：主题与摘要，(c)。 */
      subject: untrustedText({ maxChars: GMAIL_SUBJECT_MAX }).optional(),
      snippet: untrustedText({ maxChars: 300 }).optional(),
    }),
  ),
  /** 还有更多结果（只回了前 `max` 个）。 */
  more: z.boolean(),
});

// ── get_thread ───────────────────────────────────────────────────────────────

export const GetThreadInputSchema = z.strictObject({ threadId: ThreadIdInput });
export type GetThreadInput = z.output<typeof GetThreadInputSchema>;

export const GetThreadOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(GMAIL_CONNECTOR_ID),
  threadId: patternText(GMAIL_ID_PATTERN),
  messageCount: z.int().min(0),
  messages: z.array(
    z.strictObject({
      messageId: patternText(GMAIL_ID_PATTERN),
      date: structuredText(),
      from: emailText(),
      to: z.array(emailText()),
      cc: z.array(emailText()),
      labels: z.array(z.enum(GMAIL_SYSTEM_LABELS)),
      dkim: z.enum(GMAIL_AUTH_RESULTS),
      spf: z.enum(GMAIL_AUTH_RESULTS),
      subject: untrustedText({ maxChars: GMAIL_SUBJECT_MAX }),
      body: untrustedText({ maxChars: GMAIL_READ_BODY_MAX }),
      attachments: z.array(untrustedText({ maxChars: GMAIL_ATTACHMENT_NAME_MAX })),
    }),
  ),
});

// ── 写 ───────────────────────────────────────────────────────────────────────

export const CreateDraftInputSchema = z.strictObject({
  to: Recipients.min(1).describe("Recipient email addresses."),
  cc: Recipients.default([]).describe("Cc email addresses."),
  bcc: Recipients.default([]).describe("Bcc email addresses."),
  subject: Subject.describe("Subject line."),
  body: Body.describe("Plain-text body. No HTML; links are written out as plain URLs."),
});
export type CreateDraftInput = z.output<typeof CreateDraftInputSchema>;

/**
 * 发草稿：模型只给 `draftId`。其余字段是所有者在发出卡上改过的值（卡上可编辑，ADR-0290 §6），模型不要传；有值即按它覆盖草稿再发。
 */
export const SendDraftInputSchema = z.strictObject({
  draftId: z
    .string()
    .regex(GMAIL_ID_PATTERN, "draftId must be an id returned by gmail__create_draft")
    .describe("Draft id returned by gmail__create_draft."),
  to: Recipients.min(1).optional(),
  cc: Recipients.optional(),
  bcc: Recipients.optional(),
  subject: Subject.optional(),
  body: Body.optional(),
});
export type SendDraftInput = z.output<typeof SendDraftInputSchema>;

/** 发出卡上能改的字段（清单 `editableFields`）。 */
export const GMAIL_SEND_EDITABLE_FIELDS = ["to", "cc", "bcc", "subject", "body"] as const;
export const GMAIL_DRAFT_EDITABLE_FIELDS = ["to", "cc", "bcc", "subject", "body"] as const;

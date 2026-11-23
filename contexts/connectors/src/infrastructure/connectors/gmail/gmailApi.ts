import { z } from "zod";

import {
  ConnectorToolError,
  EMAIL_TEXT_PATTERN,
  type ServiceConnectorErrorCode,
} from "@sigla/agent-tooling";

import type { ConnectorHttp } from "../../../application/connectors/connectorHttp";
import {
  GMAIL_SYSTEM_LABELS,
  type GmailAuthResult,
  type GmailSystemLabel,
} from "../../../domain/connectors/gmail/gmailTools";

// Gmail API v1 的防腐层（SIGLA-2402，ADR-0288 §12）：wire 解码 + MIME 编解码。宽松解码（Google 加字段不该让 tool 失败），必需字段缺了
// 算上游形状漂移（`connector_unavailable`）。读失败抛 {@link ConnectorToolError}；写只回 HTTP 状态与对方的对象 id，由用例按「生效 /
// 确定没生效」判（429 / 5xx / 网络错误由 `ConnectorHttp` 抛出 = 结果不明）。
// 判官：https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads ·
// https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts（create / get / update PUT / send POST，
// send 发的是已存的草稿，故改过的内容先 update 再 send）·
// https://developers.google.com/workspace/gmail/api/guides/drafts（`message.raw` = base64url 的 RFC 2822 邮件）。

export interface GmailApi {
  readonly http: ConnectorHttp;
  /** `https://gmail.googleapis.com`（API 在 `/gmail/v1/users/me`）。 */
  readonly gmailBaseUrl: string;
  readonly signal?: AbortSignal;
}

const HeaderWire = z.looseObject({ name: z.string(), value: z.string().default("") });

interface PartWire {
  readonly mimeType?: string | undefined;
  readonly filename?: string | undefined;
  readonly headers?: readonly z.output<typeof HeaderWire>[] | undefined;
  readonly body?:
    { readonly data?: string | undefined; readonly size?: number | undefined } | undefined;
  readonly parts?: readonly PartWire[] | undefined;
}

const PartWireSchema: z.ZodType<PartWire> = z.lazy(() =>
  z.looseObject({
    mimeType: z.string().optional(),
    filename: z.string().optional(),
    headers: z.array(HeaderWire).optional(),
    body: z.looseObject({ data: z.string().optional(), size: z.number().optional() }).optional(),
    parts: z.array(PartWireSchema).optional(),
  }),
);

const MessageWire = z.looseObject({
  id: z.string(),
  threadId: z.string().optional(),
  labelIds: z.array(z.string()).default([]),
  snippet: z.string().default(""),
  internalDate: z.string().optional(),
  payload: PartWireSchema.optional(),
});
type MessageWireValue = z.output<typeof MessageWire>;

const ThreadListWire = z.looseObject({
  threads: z.array(z.looseObject({ id: z.string() })).default([]),
  nextPageToken: z.string().optional(),
});

const ThreadWire = z.looseObject({
  id: z.string(),
  messages: z.array(MessageWire).default([]),
});

const DraftWire = z.looseObject({
  id: z.string(),
  message: MessageWire.optional(),
});

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

function rejectStatus(status: number, what: string): never {
  if (status === 404 || status === 410) throw fail("invalid_input", `${what} was not found`);
  if (status === 403) {
    throw fail("connector_unavailable", "Gmail refused the request (permission or quota)");
  }
  if (status === 400) throw fail("invalid_input", `Gmail rejected the request for ${what}`);
  throw fail("connector_unavailable", "Gmail could not be reached");
}

function parse<T extends z.ZodType>(schema: T, json: unknown): z.output<T> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw fail("connector_unavailable", "the Gmail response could not be read");
  return parsed.data;
}

function signalOf(api: GmailApi) {
  return api.signal === undefined ? {} : { signal: api.signal };
}

function userUrl(api: GmailApi, path: string): URL {
  return new URL(`${api.gmailBaseUrl}/gmail/v1/users/me${path}`);
}

// ── base64 / 编码 ────────────────────────────────────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64UrlOf(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function bytesOfBase64Url(data: string): Uint8Array {
  const normalized = data.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeText(data: string | undefined, charset: string): string {
  if (data === undefined || data === "") return "";
  try {
    const bytes = bytesOfBase64Url(data);
    try {
      return new TextDecoder(charset, { fatal: false }).decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  } catch {
    return "";
  }
}

/** 非 ASCII 的头值按 RFC 2047 编成 `=?UTF-8?B?…?=`。 */
function encodeHeaderValue(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${bytesToBase64(new TextEncoder().encode(value))}?=`;
}

/** 正文 base64 按 76 列折行（RFC 2045）。 */
function wrapBase64(text: string): string {
  return (text.match(/.{1,76}/g) ?? []).join("\r\n");
}

export interface OutgoingEmail {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  /** 回复线程的头（改草稿时原样保留）。 */
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
}

/**
 * 纯文本邮件 → base64url 的 RFC 2822 原文（`message.raw`）。地址已按邮箱格式校验（无逗号 / 尖括号 / 换行）；主题经 schema 拒绝了控制字符，
 * 这里再编码一次非 ASCII。不写 `From`：Gmail 用连接账号本身。
 */
export function rawMessageOf(email: OutgoingEmail): string {
  const safe = (value: string) => value.replace(/[\r\n]+/g, " ");
  const headers = [
    ...(email.to.length === 0 ? [] : [`To: ${email.to.join(", ")}`]),
    ...(email.cc.length === 0 ? [] : [`Cc: ${email.cc.join(", ")}`]),
    ...(email.bcc.length === 0 ? [] : [`Bcc: ${email.bcc.join(", ")}`]),
    `Subject: ${encodeHeaderValue(safe(email.subject))}`,
    ...(email.inReplyTo === undefined ? [] : [`In-Reply-To: ${safe(email.inReplyTo)}`]),
    ...(email.references === undefined ? [] : [`References: ${safe(email.references)}`]),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = wrapBase64(bytesToBase64(new TextEncoder().encode(email.body)));
  const message = `${headers.join("\r\n")}\r\n\r\n${body}\r\n`;
  return base64UrlOf(new TextEncoder().encode(message));
}

// ── 解码 ─────────────────────────────────────────────────────────────────────

function headerOf(part: PartWire | undefined, name: string): string | undefined {
  const lower = name.toLowerCase();
  return part?.headers?.find((header) => header.name.toLowerCase() === lower)?.value;
}

function headersOf(part: PartWire | undefined, name: string): string[] {
  const lower = name.toLowerCase();
  return (part?.headers ?? [])
    .filter((header) => header.name.toLowerCase() === lower)
    .map((header) => header.value);
}

/** 拆地址列表（引号里的逗号不拆）；每段取尖括号里的地址，否则整段；不合邮箱格式的丢掉（显示名不进结果）。 */
export function addressesOf(value: string | undefined): string[] {
  if (value === undefined) return [];
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "<") angle += 1;
    if (!quoted && char === ">") angle = Math.max(0, angle - 1);
    if (char === "," && !quoted && angle === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.flatMap((part) => {
    const bracket = /<([^<>]*)>\s*$/.exec(part);
    const address = (bracket?.[1] ?? part).trim();
    return EMAIL_TEXT_PATTERN.test(address) ? [address.toLowerCase()] : [];
  });
}

function charsetOf(part: PartWire): string {
  const match = /charset="?([A-Za-z0-9._-]+)"?/i.exec(headerOf(part, "Content-Type") ?? "");
  return match?.[1]?.toLowerCase() ?? "utf-8";
}

function walk(part: PartWire | undefined, visit: (part: PartWire) => void): void {
  if (part === undefined) return;
  visit(part);
  for (const child of part.parts ?? []) walk(child, visit);
}

/** HTML → 纯文本（只在没有 text/plain 时用）：去 style / script、块级换行、去标签、解几个常见实体。 */
function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface MessageContent {
  readonly body: string;
  readonly attachments: string[];
}

function contentOf(payload: PartWire | undefined): MessageContent {
  let plain: string | null = null;
  let html: string | null = null;
  const attachments: string[] = [];
  walk(payload, (part) => {
    const filename = part.filename ?? "";
    if (filename !== "") {
      attachments.push(filename);
      return;
    }
    const mime = (part.mimeType ?? "").toLowerCase();
    if (mime === "text/plain" && plain === null)
      plain = decodeText(part.body?.data, charsetOf(part));
    if (mime === "text/html" && html === null) html = decodeText(part.body?.data, charsetOf(part));
  });
  return { body: plain ?? (html === null ? "" : htmlToText(html)), attachments };
}

function systemLabels(labelIds: readonly string[]): GmailSystemLabel[] {
  return labelIds.filter((label): label is GmailSystemLabel =>
    (GMAIL_SYSTEM_LABELS as readonly string[]).includes(label),
  );
}

function verdict(value: string | undefined): GmailAuthResult {
  if (value === undefined || value === "none" || value === "neutral") return "none";
  return value === "pass" ? "pass" : "fail";
}

/**
 * Gmail 自己加的 `Authentication-Results`（authserv-id `mx.google.com`，排在最前）里的 DKIM / SPF 判定；发件方自带的同名头不认。
 */
function authResultsOf(payload: PartWire | undefined): {
  readonly dkim: GmailAuthResult;
  readonly spf: GmailAuthResult;
} {
  const ours = headersOf(payload, "Authentication-Results").find((value) =>
    /^\s*mx\.google\.com\s*;/i.test(value),
  );
  return {
    dkim: verdict(/\bdkim=([a-z]+)/i.exec(ours ?? "")?.[1]?.toLowerCase()),
    spf: verdict(/\bspf=([a-z]+)/i.exec(ours ?? "")?.[1]?.toLowerCase()),
  };
}

function dateOf(message: MessageWireValue): string {
  const ms = Number(message.internalDate ?? "");
  return new Date(Number.isFinite(ms) ? ms : 0).toISOString();
}

// ── 读 ───────────────────────────────────────────────────────────────────────

export interface ThreadSummary {
  readonly threadId: string;
  readonly date: string;
  readonly from: string | null;
  readonly messageCount: number;
  readonly unread: boolean;
  readonly labels: GmailSystemLabel[];
  readonly subject: string;
  readonly snippet: string;
}

/** 搜线程：`threads.list` 拿 id，再逐个 `threads.get format=metadata` 取发件人 / 主题 / 标签（列表本身不带）。 */
export async function searchThreads(
  api: GmailApi,
  input: { readonly query: string; readonly max: number },
): Promise<{ readonly threads: ThreadSummary[]; readonly more: boolean }> {
  const url = userUrl(api, "/threads");
  url.searchParams.set("maxResults", String(input.max));
  if (input.query !== "") url.searchParams.set("q", input.query);
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that search");
  const list = parse(ThreadListWire, response.json);
  const ids = list.threads.slice(0, input.max);
  // 逐线程取 metadata 是并发扇出：先整笔预扣令牌，不够就整次拒，不半途花掉
  const fanOut = api.http.reserve(ids.length);
  const threads = await Promise.all(
    ids.map(async ({ id }): Promise<ThreadSummary> => {
      const threadUrl = userUrl(api, `/threads/${encodeURIComponent(id)}`);
      threadUrl.searchParams.set("format", "metadata");
      for (const header of ["From", "Subject"])
        threadUrl.searchParams.append("metadataHeaders", header);
      const got = await fanOut.request({
        method: "GET",
        url: threadUrl.toString(),
        ...signalOf(api),
      });
      if (got.status !== 200) rejectStatus(got.status, "that thread");
      const thread = parse(ThreadWire, got.json);
      const last = thread.messages.at(-1);
      const labels = new Set(thread.messages.flatMap((message) => message.labelIds));
      return {
        threadId: thread.id,
        date: last === undefined ? new Date(0).toISOString() : dateOf(last),
        from: addressesOf(headerOf(last?.payload, "From"))[0] ?? null,
        messageCount: thread.messages.length,
        unread: labels.has("UNREAD"),
        labels: systemLabels([...labels]),
        subject: headerOf(thread.messages[0]?.payload, "Subject") ?? "",
        snippet: last?.snippet ?? "",
      };
    }),
  );
  return { threads, more: list.nextPageToken !== undefined };
}

export interface ThreadMessage {
  readonly messageId: string;
  readonly date: string;
  readonly from: string | null;
  readonly to: string[];
  readonly cc: string[];
  readonly labels: GmailSystemLabel[];
  readonly dkim: GmailAuthResult;
  readonly spf: GmailAuthResult;
  readonly subject: string;
  readonly body: string;
  readonly attachments: string[];
}

/** 读整个线程（`format=full`）。 */
export async function getThread(
  api: GmailApi,
  threadId: string,
): Promise<{ readonly threadId: string; readonly messages: ThreadMessage[] }> {
  const url = userUrl(api, `/threads/${encodeURIComponent(threadId)}`);
  url.searchParams.set("format", "full");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that thread");
  const thread = parse(ThreadWire, response.json);
  return {
    threadId: thread.id,
    messages: thread.messages.map((message) => {
      const content = contentOf(message.payload);
      return {
        messageId: message.id,
        date: dateOf(message),
        from: addressesOf(headerOf(message.payload, "From"))[0] ?? null,
        to: addressesOf(headerOf(message.payload, "To")),
        cc: addressesOf(headerOf(message.payload, "Cc")),
        labels: systemLabels(message.labelIds),
        ...authResultsOf(message.payload),
        subject: headerOf(message.payload, "Subject") ?? "",
        body: content.body,
        attachments: content.attachments,
      };
    }),
  };
}

// ── 收到邮件条件的增量读（SIGLA-2404，ADR-0297 §2 / §4）────────────────────────────
// 判官：https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile（`historyId` = 邮箱当前游标）·
// https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list（`startHistoryId` 之后的记录；起点太旧或
// 无效回 404，要整体重同步）· https://developers.google.com/workspace/gmail/api/guides/sync（增量同步：存最新 `historyId`，404 即全量）。

const ProfileWire = z.looseObject({ historyId: z.string().regex(/^\d{1,20}$/) });

const HistoryListWire = z.looseObject({
  history: z
    .array(
      z.looseObject({
        id: z.string().regex(/^\d{1,20}$/),
        messagesAdded: z
          .array(
            z.looseObject({
              message: z.looseObject({
                id: z.string(),
                threadId: z.string().optional(),
                labelIds: z.array(z.string()).default([]),
              }),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
  historyId: z.string().regex(/^\d{1,20}$/),
  nextPageToken: z.string().optional(),
});

/** 邮箱当前的 `historyId`（首检定基线用）。 */
export async function getProfileHistoryId(api: GmailApi): Promise<string> {
  const response = await api.http.request({
    method: "GET",
    url: userUrl(api, "/profile").toString(),
    ...signalOf(api),
  });
  if (response.status !== 200) rejectStatus(response.status, "the mailbox profile");
  return parse(ProfileWire, response.json).historyId;
}

export interface AddedMessageRecord {
  /** 加入这封邮件的 history 记录 id。 */
  readonly historyId: string;
  readonly messageId: string;
  readonly threadId: string;
  readonly labels: GmailSystemLabel[];
}

export interface HistoryPage {
  readonly added: AddedMessageRecord[];
  /** 邮箱当前的 `historyId`。 */
  readonly historyId: string;
  readonly nextPageToken: string | null;
}

/** `history.list` 的一页（只要 `messageAdded`）。起点失效（404）→ null。 */
export async function listAddedHistory(
  api: GmailApi,
  input: {
    readonly startHistoryId: string;
    readonly pageToken: string | null;
    readonly max: number;
  },
): Promise<HistoryPage | null> {
  const url = userUrl(api, "/history");
  url.searchParams.set("startHistoryId", input.startHistoryId);
  url.searchParams.set("historyTypes", "messageAdded");
  url.searchParams.set("maxResults", String(input.max));
  if (input.pageToken !== null) url.searchParams.set("pageToken", input.pageToken);
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status === 404) return null;
  if (response.status !== 200) rejectStatus(response.status, "the mailbox history");
  const page = parse(HistoryListWire, response.json);
  return {
    added: page.history.flatMap((record) =>
      record.messagesAdded.map(({ message }) => ({
        historyId: record.id,
        messageId: message.id,
        threadId: message.threadId ?? message.id,
        labels: systemLabels(message.labelIds),
      })),
    ),
    historyId: page.historyId,
    nextPageToken: page.nextPageToken ?? null,
  };
}

/** Gmail 自己的 `Authentication-Results` 里 `dkim=pass` 的签名域（`header.d`，没有则取 `header.i` 的域），小写。 */
export function dkimPassDomainsOf(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value.split(";").flatMap((segment) => {
    if (!/^\s*dkim=pass\b/i.test(segment)) return [];
    const domain = /\bheader\.d=([^\s;()]+)/i.exec(segment)?.[1];
    const identity = /\bheader\.i=([^\s;()]+)/i.exec(segment)?.[1];
    const signer = (domain ?? identity?.slice(identity.lastIndexOf("@") + 1) ?? "")
      .toLowerCase()
      .replace(/\.$/, "");
    return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(signer) ? [signer] : [];
  });
}

export interface MessageMeta {
  readonly messageId: string;
  readonly date: string;
  readonly from: string | null;
  readonly labels: GmailSystemLabel[];
  readonly dkim: GmailAuthResult;
  readonly spf: GmailAuthResult;
  readonly dkimPassDomains: string[];
}

/** 一封邮件的 metadata（只要 From 与 Authentication-Results，不取主题 / 正文）。已被删 → null。 */
export async function getMessageMeta(
  api: GmailApi,
  messageId: string,
): Promise<MessageMeta | null> {
  const url = userUrl(api, `/messages/${encodeURIComponent(messageId)}`);
  url.searchParams.set("format", "metadata");
  for (const header of ["From", "Authentication-Results"]) {
    url.searchParams.append("metadataHeaders", header);
  }
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status === 404) return null;
  if (response.status !== 200) rejectStatus(response.status, "that message");
  const message = parse(MessageWire, response.json);
  const ours = headersOf(message.payload, "Authentication-Results").find((value) =>
    /^\s*mx\.google\.com\s*;/i.test(value),
  );
  return {
    messageId: message.id,
    date: dateOf(message),
    from: addressesOf(headerOf(message.payload, "From"))[0] ?? null,
    labels: systemLabels(message.labelIds),
    ...authResultsOf(message.payload),
    dkimPassDomains: dkimPassDomainsOf(ours),
  };
}

export interface DraftContent {
  readonly draftId: string;
  readonly threadId: string | null;
  readonly to: string[];
  readonly cc: string[];
  readonly bcc: string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: string[];
  readonly inReplyTo: string | undefined;
  readonly references: string | undefined;
}

/** 读草稿（`format=full`）。不存在 → `invalid_input`（not found）。 */
export async function getDraft(api: GmailApi, draftId: string): Promise<DraftContent> {
  const url = userUrl(api, `/drafts/${encodeURIComponent(draftId)}`);
  url.searchParams.set("format", "full");
  const response = await api.http.request({ method: "GET", url: url.toString(), ...signalOf(api) });
  if (response.status !== 200) rejectStatus(response.status, "that draft");
  const draft = parse(DraftWire, response.json);
  const payload = draft.message?.payload;
  const content = contentOf(payload);
  return {
    draftId: draft.id,
    threadId: draft.message?.threadId ?? null,
    to: addressesOf(headerOf(payload, "To")),
    cc: addressesOf(headerOf(payload, "Cc")),
    bcc: addressesOf(headerOf(payload, "Bcc")),
    subject: headerOf(payload, "Subject") ?? "",
    body: content.body,
    attachments: content.attachments,
    inReplyTo: headerOf(payload, "In-Reply-To"),
    references: headerOf(payload, "References"),
  };
}

// ── 写 ───────────────────────────────────────────────────────────────────────

export interface GmailWriteResponse {
  readonly status: number;
  /** 2xx 时对方的对象 id（草稿 id / 发出的消息 id）；其余 null。 */
  readonly id: string | null;
}

function idOf(json: unknown): string | null {
  if (typeof json !== "object" || json === null) return null;
  const value = (json as Record<string, unknown>)["id"];
  return typeof value === "string" ? value : null;
}

export async function createDraft(api: GmailApi, raw: string): Promise<GmailWriteResponse> {
  const response = await api.http.request({
    method: "POST",
    url: userUrl(api, "/drafts").toString(),
    body: { message: { raw } },
    ...signalOf(api),
  });
  return { status: response.status, id: idOf(response.json) };
}

/** 用新原文替换草稿内容（保留线程）。 */
export async function updateDraft(
  api: GmailApi,
  input: { readonly draftId: string; readonly raw: string; readonly threadId: string | null },
): Promise<GmailWriteResponse> {
  const response = await api.http.request({
    method: "PUT",
    url: userUrl(api, `/drafts/${encodeURIComponent(input.draftId)}`).toString(),
    body: {
      id: input.draftId,
      message: { raw: input.raw, ...(input.threadId === null ? {} : { threadId: input.threadId }) },
    },
    ...signalOf(api),
  });
  return { status: response.status, id: idOf(response.json) };
}

/** 发出已存的草稿（回发出的消息 id）。 */
export async function sendDraft(api: GmailApi, draftId: string): Promise<GmailWriteResponse> {
  const response = await api.http.request({
    method: "POST",
    url: userUrl(api, "/drafts/send").toString(),
    body: { id: draftId },
    ...signalOf(api),
  });
  return { status: response.status, id: idOf(response.json) };
}

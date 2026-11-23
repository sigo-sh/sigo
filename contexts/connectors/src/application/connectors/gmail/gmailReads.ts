import type { z } from "zod";

import {
  buildConnectorReadOutput,
  ConnectorToolError,
  toConnectorToolFailure,
} from "@sigla/agent-tooling";

import {
  EXCLUDED_LABELS,
  type EmailMessageReading,
  type MailboxReading,
} from "../../../domain/connectors/gmail/gmailReadings";
import {
  GetThreadInputSchema,
  GetThreadOutputSchema,
  GMAIL_CONNECTOR_ID,
  GMAIL_READ_BODY_MAX,
  GMAIL_THREAD_MESSAGES_MAX,
  GMAIL_TOOL_NAMES,
  SearchThreadsInputSchema,
  SearchThreadsOutputSchema,
  type GmailReadToolName,
} from "../../../domain/connectors/gmail/gmailTools";
import {
  getMessageMeta,
  getProfileHistoryId,
  getThread,
  listAddedHistory,
  searchThreads,
  type AddedMessageRecord,
  type GmailApi,
} from "../../../infrastructure/connectors/gmail/gmailApi";
import type { CalendarReadResult } from "../google-calendar/googleCalendarReads";

// `gmail__*` 读 tool 的用例（SIGLA-2402，ADR-0291 §3.6 / ADR-0292 §2）：列表只回 (a)(b)，主题 / 摘要按需；正文、附件名只在 get_thread。
// 污染来源的 ref = 线程 id + 发件地址（ADR-0292 §1，不存正文）。失败作为 `{ error, message }` 结果回给模型，消息不含上游原文与凭据。

export interface GmailReadContext {
  readonly api: GmailApi;
  readonly now: () => number;
  /** 该 bot 在 Gmail 上有多个连接时，本次用的连接别名。 */
  readonly alias?: string;
}

/** 没有可用发件地址时的占位（(b) 白名单内，不污染）。 */
const UNKNOWN_SENDER = "unknown@unknown.invalid";

function inputOf<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConnectorToolError(
      "invalid_input",
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
    );
  }
  return parsed.data;
}

export async function runGmailRead(
  name: GmailReadToolName,
  rawInput: unknown,
  context: GmailReadContext,
): Promise<CalendarReadResult> {
  try {
    const built = await read(name, rawInput, context);
    return { ...built, errorCode: null, reauthConnectionId: null };
  } catch (error) {
    const failure = toConnectorToolFailure(error, "Gmail");
    return {
      output: failure,
      errorCode: failure.error,
      taintSources: [],
      reauthConnectionId: null,
    };
  }
}

async function read(name: GmailReadToolName, rawInput: unknown, context: GmailReadContext) {
  const envelope = () => ({
    asOf: new Date(context.now()).toISOString(),
    connector: GMAIL_CONNECTOR_ID,
    ...(context.alias === undefined ? {} : { connection: context.alias }),
  });
  switch (name) {
    case GMAIL_TOOL_NAMES.searchThreads: {
      const input = inputOf(SearchThreadsInputSchema, rawInput);
      const found = await searchThreads(context.api, { query: input.query, max: input.max });
      const subjects = input.detail === "subjects";
      return buildConnectorReadOutput(SearchThreadsOutputSchema, {
        envelope: envelope(),
        body: {
          threads: found.threads.map((thread) => ({
            threadId: thread.threadId,
            date: thread.date,
            from: thread.from ?? UNKNOWN_SENDER,
            messageCount: thread.messageCount,
            unread: thread.unread,
            labels: thread.labels,
            ...(subjects ? { subject: thread.subject, snippet: thread.snippet } : {}),
          })),
          more: found.more,
          cards: [],
        },
        origin: { kind: "connector", ref: `search:${input.query}`.slice(0, 200) },
      });
    }
    case GMAIL_TOOL_NAMES.getThread: {
      const input = inputOf(GetThreadInputSchema, rawInput);
      const thread = await getThread(context.api, input.threadId);
      const shown = thread.messages.slice(-GMAIL_THREAD_MESSAGES_MAX);
      const longest = Math.max(0, ...shown.map((message) => message.body.length));
      const senders = [...new Set(shown.flatMap((message) => message.from ?? []))];
      return buildConnectorReadOutput(GetThreadOutputSchema, {
        envelope: {
          ...envelope(),
          ...(shown.length < thread.messages.length
            ? { truncated: { shown: shown.length, total: thread.messages.length } }
            : longest > GMAIL_READ_BODY_MAX
              ? { truncated: { shown: GMAIL_READ_BODY_MAX, total: longest } }
              : {}),
        },
        body: {
          threadId: thread.threadId,
          messageCount: thread.messages.length,
          messages: shown.map((message) => ({
            messageId: message.messageId,
            date: message.date,
            from: message.from ?? UNKNOWN_SENDER,
            to: message.to,
            cc: message.cc,
            labels: message.labels,
            dkim: message.dkim,
            spf: message.spf,
            subject: message.subject,
            body: message.body,
            attachments: message.attachments,
          })),
          cards: [],
        },
        origin: {
          kind: "connector",
          ref: `${thread.threadId} from ${senders.join(", ") || "unknown sender"}`,
        },
      });
    }
  }
}

// ── 收到邮件条件的增量读（SIGLA-2404，ADR-0297 §2 / §4）────────────────────────────

/** `history.list` 一页最多几条记录、一次读最多翻几页。 */
const HISTORY_PAGE_SIZE = 500;
const HISTORY_PAGES_PER_READ = 4;
/**
 * 一拍里一个连接最多取几封新邮件的 metadata：与 tool 共用连接级令牌桶（缺省 burst 20），留出余量。超出的留到下一拍（游标只推到处理过的那条
 * 记录）——往邮箱灌信只会拖慢、不会放大检查读（ADR-0297 §2 理由 4）。
 */
const MAILBOX_META_PER_READ = 10;

/**
 * 收到邮件条件的读（ADR-0297 §2）：从 `startHistoryId` 起 `users.history.list`（只要 `messageAdded`）→ 逐封 `messages.get format=metadata`
 * 只取 From 与 Authentication-Results（主题 / 正文不取）。不经模型、不经外壳构建器，也不经 `admit`——条件拉取不计入每日调用上限（ADR-0298 §2）。
 * 没有起点（到期条件全都要定基线）或起点已失效（404）→ 只取邮箱当前游标，不读增量。
 */
export async function readMailboxDelta(
  api: GmailApi,
  input: { readonly startHistoryId: string | null; readonly checkedAt: string },
): Promise<MailboxReading> {
  const baseline = async (): Promise<MailboxReading> => ({
    dataTime: input.checkedAt,
    from: null,
    through: await getProfileHistoryId(api),
    messages: [],
  });
  if (input.startHistoryId === null) return baseline();

  const added: AddedMessageRecord[] = [];
  let pageToken: string | null = null;
  let through: string | null = null;
  for (let page = 0; page < HISTORY_PAGES_PER_READ; page += 1) {
    const got = await listAddedHistory(api, {
      startHistoryId: input.startHistoryId,
      pageToken,
      max: HISTORY_PAGE_SIZE,
    });
    if (got === null) return baseline();
    added.push(...got.added);
    pageToken = got.nextPageToken;
    if (pageToken === null) {
      through = got.historyId;
      break;
    }
  }

  // 自己发出的 / 草稿 / 垃圾邮件 / 回收站先按 history 里的标签挡掉，不为它们取 metadata
  const seen = new Set<string>();
  const candidates = added.filter((record) => {
    if (seen.has(record.messageId)) return false;
    seen.add(record.messageId);
    return !record.labels.some((label) => EXCLUDED_LABELS.has(label));
  });
  // 超出单拍预算（或页没翻完）：只处理到某条记录为止（同一条记录里的邮件不拆开），游标停在那里
  let taken = candidates;
  if (candidates.length > MAILBOX_META_PER_READ) {
    const lastId = candidates[MAILBOX_META_PER_READ - 1]!.historyId;
    taken = candidates.filter(
      (record, index) => index < MAILBOX_META_PER_READ || record.historyId === lastId,
    );
    through = lastId;
  } else if (through === null) {
    through = added.at(-1)?.historyId ?? input.startHistoryId;
  }

  // 并发扇出：先整笔预扣令牌，不够就整拍让位（游标不动、下一拍再来），不半途花掉
  const fanOut: GmailApi = { ...api, http: api.http.reserve(taken.length) };
  const metas = await Promise.all(
    taken.map(async (record): Promise<EmailMessageReading | null> => {
      const meta = await getMessageMeta(fanOut, record.messageId);
      return meta === null
        ? null
        : {
            messageId: meta.messageId,
            threadId: record.threadId,
            historyId: record.historyId,
            date: meta.date,
            from: meta.from,
            labels: meta.labels,
            dkim: meta.dkim,
            spf: meta.spf,
            dkimPassDomains: meta.dkimPassDomains,
          };
    }),
  );
  return {
    dataTime: input.checkedAt,
    from: input.startHistoryId,
    through,
    messages: metas.filter((meta): meta is EmailMessageReading => meta !== null),
  };
}

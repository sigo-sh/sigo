import { z } from "zod";

import { guardedFetch } from "../../../application/connectors/connectorHttp";
import { checkEgress, type EgressPolicy } from "../../../domain/connectors/egressPolicy";

/** Channel 渲染器会产出的（Bot API 的 wire 类型归本客户端，核心的 Channel 渲染读它） entity 种类（Bot API `MessageEntity` 的子集）。 */
export type TelegramEntity =
  | {
      readonly type: "bold" | "code" | "pre" | "url";
      readonly offset: number;
      readonly length: number;
    }
  | {
      readonly type: "text_link";
      readonly offset: number;
      readonly length: number;
      readonly url: string;
    };

// Telegram Bot API 的防腐层（SIGLA-2400，ADR-0291 §3.5）：平台 bot 调 `sendMessage` 与按钮回调的 `answerCallbackQuery`；Channel 另用
// `createForumTopic`（SIGLA-2467）、语音下载 `getFile`（SIGLA-2474）与审批卡改写 `editMessageText`（SIGLA-2471）。判官：https://core.telegram.org/bots/api
// - token 只在请求路径里（`/bot<token>/<method>`，官方唯一形式），🔒 永不进日志、错误文本、结果；出网错误由 `guardedFetch` 给通用文案；
// - 从不设 `parse_mode`：格式只经显式 `entities`（Channel 渲染，SIGLA-2469）；关闭链接预览（`link_preview_options.is_disabled`）；
// - 429 回包里的 `parameters.retry_after`（秒）原样带回给调用方；开了 `rateLimitRetry`（Channel 出站，SIGLA-2466 review S1）的实例在这一层
//   统一按它等了重发——发消息、改卡、topic 建 / 改 / 删、回调应答走同一条（https://core.telegram.org/bots/api#responseparameters）。
//   草稿与文件下载不重发（草稿可丢，由草稿流自己退避）；
// - 本地替身 base URL 只认 `SIGLA_ENV = local` 下的裸回环 origin（`resolveTelegramApiBase`），部署环境带了覆盖即按未配置处理。

export const TELEGRAM_API_ORIGIN = "https://api.telegram.org";
export const TELEGRAM_API_EGRESS = ["api.telegram.org"] as const;

/** 本环境的平台 bot（Worker secret + var 解析好）。 */
export interface TelegramBotConfig {
  /** `@` 后的用户名，拼绑定链接用（var `TELEGRAM_BOT_USERNAME`）。 */
  readonly username: string;
  /** BotFather token（Worker secret `TELEGRAM_BOT_TOKEN`）。 */
  readonly token: string;
  readonly apiBaseUrl: string;
  /** 只在本地替身时有：出网策略放行这个回环 origin。 */
  readonly devLoopbackOrigin?: string;
}

/** `TELEGRAM_API_BASE_URL` 覆盖只认 local 的裸回环 origin；部署环境带覆盖 → 抛错（调用方按未配置处理）。 */
export function resolveTelegramApiBase(input: {
  readonly siglaEnv: string | undefined;
  readonly overrideBaseUrl: string | undefined;
}): { readonly apiBaseUrl: string; readonly devLoopbackOrigin?: string } {
  const override = input.overrideBaseUrl?.trim() ?? "";
  if (override === "") return { apiBaseUrl: TELEGRAM_API_ORIGIN };
  if (input.siglaEnv !== "local") {
    throw new Error("a Telegram API base URL override is only allowed when SIGLA_ENV is local");
  }
  const base = new URL(override);
  if (
    base.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(base.hostname) ||
    base.pathname !== "/" ||
    base.search !== ""
  ) {
    throw new Error("the Telegram API base URL override must be a bare loopback origin");
  }
  return { apiBaseUrl: base.origin, devLoopbackOrigin: base.origin };
}

/** Telegram 用户名：5–32 位字母数字下划线（https://core.telegram.org/bots/features#botfather）。 */
export const TELEGRAM_BOT_USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

const SendMessageResponseSchema = z.looseObject({
  ok: z.boolean(),
  result: z.looseObject({ message_id: z.number().int() }).optional(),
  error_code: z.number().int().optional(),
});

const RetryAfterSchema = z.looseObject({
  parameters: z.looseObject({ retry_after: z.number().int().nonnegative() }),
});

const OkResponseSchema = z.looseObject({ ok: z.literal(true) });

const ForumTopicResponseSchema = z.looseObject({
  ok: z.boolean(),
  result: z.looseObject({ message_thread_id: z.number().int().positive() }).optional(),
});

const GetFileResponseSchema = z.looseObject({
  ok: z.boolean(),
  result: z
    .looseObject({
      file_size: z.number().int().nonnegative().optional(),
      file_path: z.string().min(1).optional(),
    })
    .optional(),
});

/** 下载文件的超时：语音 ≤ 20 MB，Telegram 文件服务器正常几秒内给完。 */
const DOWNLOAD_TIMEOUT_MS = 30_000;

/** 一次下载的结局：`downloaded`（字节只在内存里）；`too_large`（超过调用方给的上限）；`failed`（file_id 无效 / 没有路径 / 网络断 / 非 200）。 */
export type TelegramDownloadOutcome =
  | { readonly kind: "downloaded"; readonly bytes: Uint8Array }
  | { readonly kind: "too_large" }
  | { readonly kind: "failed" };

/**
 * 一次发送的结局：`sent`；`blocked`（403：所有者把 bot 拉黑 / 删了会话，或 400 chat not found——连接要重新绑定）；`rate_limited`（429）；
 * `rejected`（其余 4xx：对方明确没接受）；`unresolved`（发出后 5xx / 网络断 / 读不懂回包：可能已送达，永不重发）；`not_sent`（没发出去：
 * 出网边界拦下、连不上）。
 */
export type TelegramSendOutcome =
  | { readonly kind: "sent"; readonly messageId: string }
  /** 发进私聊 topic 时 topic 已不在（所有者删了，SIGLA-2468）：调用方重建 topic 再发。只在带了 `messageThreadId` 时出现。 */
  | { readonly kind: "topic_missing" }
  /** 429：`retryAfterSeconds` = 回包 `parameters.retry_after`（没给 = null）。 */
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds: number | null }
  | { readonly kind: "blocked" | "rejected" | "unresolved" | "not_sent" };

/**
 * 一次草稿推送的结局（草稿可丢：调用方只据此退避，不重发旧草稿）。`blocked` 同 {@link TelegramSendOutcome}：403 / 400 chat not found，
 * 连接要重新绑定（SIGLA-2473）。
 */
export type TelegramDraftOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds: number | null }
  | { readonly kind: "blocked" | "failed" };

/** 改 / 删 topic 的结局：`topic_missing` = topic 已不在（调用方按需重建或忽略）。 */
export type TelegramTopicOutcome = "done" | "topic_missing" | "failed";

/**
 * 400 回包里「topic 不在了」的几种描述。官方文档没列错误文本（https://core.telegram.org/bots/api#making-requests 只说 `description`
 * 人类可读），这里按 Bot API 实际回的 `message thread not found` 与 MTProto 错误名兜底；以 testnet 实测为准（SIGLA-2478）。
 */
const TOPIC_MISSING = /message thread not found|TOPIC_DELETED|TOPIC_ID_INVALID/i;

function retryAfterOf(text: string): number | null {
  const parsed = RetryAfterSchema.safeParse(safeJson(text));
  return parsed.success ? parsed.data.parameters.retry_after : null;
}

/** 429 退避策略：至多发几次、单次最多等多久（超过就放弃，把限流结局交回调用方）。 */
export interface TelegramRateLimitRetry {
  readonly attempts: number;
  readonly maxWaitSeconds: number;
  /** 测试可换成不真等。 */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Channel 出站的退避（ADR-0306 §8）：至多 3 次、单次至多等 30 秒。 */
export const CHANNEL_RATE_LIMIT_RETRY: TelegramRateLimitRetry = { attempts: 3, maxWaitSeconds: 30 };

type BotApiResponse = { readonly status: number; readonly text: string };

export class TelegramBotApi {
  private readonly config: TelegramBotConfig;
  private readonly fetcher: typeof fetch;
  private readonly retry: TelegramRateLimitRetry | null;

  constructor(
    config: TelegramBotConfig,
    fetcher: typeof fetch,
    options: { readonly rateLimitRetry?: TelegramRateLimitRetry } = {},
  ) {
    this.config = config;
    this.fetcher = fetcher;
    this.retry = options.rateLimitRetry ?? null;
  }

  /** POST 一个 Bot API 方法（JSON 体）；开了退避时 429 按 `retry_after` 等了重发。网络错误照常抛。 */
  private async post(
    method: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<BotApiResponse> {
    const attempts = this.retry?.attempts ?? 1;
    for (let attempt = 1; ; attempt += 1) {
      const response = await guardedFetch(
        { policy: this.policy(), fetch: this.fetcher },
        {
          method: "POST",
          url: `${this.config.apiBaseUrl}/bot${this.config.token}/${method}`,
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(body),
          ...(signal === undefined ? {} : { signal }),
        },
      );
      if (response.status !== 429 || this.retry === null || attempt >= attempts) return response;
      const wait = retryAfterOf(response.text) ?? 1;
      if (wait > this.retry.maxWaitSeconds) return response;
      await (this.retry.sleep ?? sleepMs)(wait * 1000);
    }
  }

  private policy(): EgressPolicy {
    return {
      allowHosts: TELEGRAM_API_EGRESS,
      ...(this.config.devLoopbackOrigin === undefined
        ? {}
        : { devLoopbackOrigin: this.config.devLoopbackOrigin }),
    };
  }

  /**
   * 给一个私聊发纯文本。`beforeSend` 回 false 即不发（对外写执行账本已被别处推进）；它在真正发出前一刻调用，之后的失败都可能已送达。
   */
  async sendMessage(
    chatId: string,
    text: string,
    options: {
      readonly beforeSend?: () => boolean;
      readonly signal?: AbortSignal;
      /** 消息下的一排回调按钮（绑定回执的「Disconnect」）；`callbackData` ≤ 64 字节。 */
      readonly buttons?: readonly { readonly text: string; readonly callbackData: string }[];
      /** 发进私聊里的某个 topic（Channel，ADR-0306 §4）；缺省 = 主聊天。 */
      readonly messageThreadId?: number;
      /** 格式（Channel 渲染，SIGLA-2469）：显式 entity，不用 `parse_mode`。 */
      readonly entities?: readonly TelegramEntity[];
    } = {},
  ): Promise<TelegramSendOutcome> {
    if (options.beforeSend !== undefined && !options.beforeSend()) return { kind: "not_sent" };
    let response: BotApiResponse;
    try {
      response = await this.post(
        "sendMessage",
        {
          chat_id: chatId,
          ...(options.messageThreadId === undefined
            ? {}
            : { message_thread_id: options.messageThreadId }),
          text,
          ...(options.entities === undefined || options.entities.length === 0
            ? {}
            : { entities: options.entities }),
          link_preview_options: { is_disabled: true },
          ...(options.buttons === undefined
            ? {}
            : {
                reply_markup: {
                  inline_keyboard: [
                    options.buttons.map((button) => ({
                      text: button.text,
                      callback_data: button.callbackData,
                    })),
                  ],
                },
              }),
        },
        options.signal,
      );
    } catch {
      return { kind: "unresolved" };
    }
    const parsed = SendMessageResponseSchema.safeParse(safeJson(response.text));
    if (response.status === 200 && parsed.success && parsed.data.ok && parsed.data.result) {
      return { kind: "sent", messageId: String(parsed.data.result.message_id) };
    }
    if (response.status === 403) return { kind: "blocked" };
    if (response.status === 400 && /chat not found/i.test(response.text))
      return { kind: "blocked" };
    if (
      response.status === 400 &&
      options.messageThreadId !== undefined &&
      TOPIC_MISSING.test(response.text)
    ) {
      return { kind: "topic_missing" };
    }
    if (response.status === 429)
      return { kind: "rate_limited", retryAfterSeconds: retryAfterOf(response.text) };
    if (response.status >= 400 && response.status < 500) return { kind: "rejected" };
    return { kind: "unresolved" };
  }

  /**
   * 生成中的流式草稿（Channel，SIGLA-2469）：同一 `draftId`（非零）的更新在客户端是连贯动画；草稿 30 秒过期，生成没结束就要定期再推；
   * 结束后必须另用 `sendMessage` 落定。空 `text` = 「Thinking…」占位。`canStop` 让客户端显示停止按钮，点了会收到
   * `stopped_message_generation` update。https://core.telegram.org/bots/api#sendmessagedraft
   */
  async sendMessageDraft(
    chatId: string,
    draft: {
      readonly draftId: number;
      readonly text: string;
      readonly entities?: readonly TelegramEntity[];
      readonly messageThreadId?: number;
      readonly canStop?: boolean;
    },
  ): Promise<TelegramDraftOutcome> {
    let response: { readonly status: number; readonly text: string };
    try {
      response = await guardedFetch(
        { policy: this.policy(), fetch: this.fetcher },
        {
          method: "POST",
          url: `${this.config.apiBaseUrl}/bot${this.config.token}/sendMessageDraft`,
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            ...(draft.messageThreadId === undefined
              ? {}
              : { message_thread_id: draft.messageThreadId }),
            draft_id: draft.draftId,
            text: draft.text,
            ...(draft.entities === undefined || draft.entities.length === 0
              ? {}
              : { entities: draft.entities }),
            ...(draft.canStop === true ? { can_stop: true } : {}),
          }),
        },
      );
    } catch {
      return { kind: "failed" };
    }
    if (response.status === 200 && OkResponseSchema.safeParse(safeJson(response.text)).success) {
      return { kind: "sent" };
    }
    if (response.status === 403) return { kind: "blocked" };
    if (response.status === 400 && /chat not found/i.test(response.text))
      return { kind: "blocked" };
    if (response.status === 429)
      return { kind: "rate_limited", retryAfterSeconds: retryAfterOf(response.text) };
    return { kind: "failed" };
  }

  /**
   * 在所有者与平台 bot 的私聊里建一个 topic（ADR-0306 §4，Bot API 9.3 起私聊可建）：成功 → `message_thread_id`；其余（拉黑、没开私聊
   * topic、网络断）一律 null，调用方下次需要时再建。
   * https://core.telegram.org/bots/api#createforumtopic
   */
  async createForumTopic(chatId: string, name: string): Promise<number | null> {
    let response: BotApiResponse;
    try {
      // topic 名 1–128 字符
      response = await this.post("createForumTopic", {
        chat_id: chatId,
        name: name.slice(0, 128) || "Bot",
      });
    } catch {
      return null;
    }
    const parsed = ForumTopicResponseSchema.safeParse(safeJson(response.text));
    return response.status === 200 && parsed.success && parsed.data.ok && parsed.data.result
      ? parsed.data.result.message_thread_id
      : null;
  }

  /**
   * 下载一个文件（Channel 语音，SIGLA-2474）：先 `getFile` 拿 `file_path`，再从 `/file/bot<token>/<file_path>` 取字节。Bot 至多能下 20 MB；
   * `maxBytes` 是调用方的上限——`getFile` 报的大小超了就不下，没报大小时边读边数、超了即停。字节只在内存里，不落盘。
   * https://core.telegram.org/bots/api#getfile · https://core.telegram.org/bots/api#file
   */
  async downloadFile(fileId: string, maxBytes: number): Promise<TelegramDownloadOutcome> {
    let meta: { readonly status: number; readonly text: string };
    try {
      meta = await guardedFetch(
        { policy: this.policy(), fetch: this.fetcher },
        {
          method: "GET",
          url: `${this.config.apiBaseUrl}/bot${this.config.token}/getFile?file_id=${encodeURIComponent(fileId)}`,
          headers: { accept: "application/json" },
        },
      );
    } catch {
      return { kind: "failed" };
    }
    const parsed = GetFileResponseSchema.safeParse(safeJson(meta.text));
    const file =
      meta.status === 200 && parsed.success && parsed.data.ok ? parsed.data.result : undefined;
    if (file?.file_path === undefined) return { kind: "failed" };
    if (file.file_size !== undefined && file.file_size > maxBytes) return { kind: "too_large" };
    const url = `${this.config.apiBaseUrl}/file/bot${this.config.token}/${file.file_path}`;
    if (!checkEgress(url, this.policy()).ok) return { kind: "failed" };
    try {
      const response = await this.fetcher(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        return { kind: "failed" };
      }
      const bytes = await readBytesCapped(response, maxBytes);
      return bytes === null ? { kind: "too_large" } : { kind: "downloaded", bytes };
    } catch {
      return { kind: "failed" };
    }
  }

  /**
   * 给私聊里的 topic 改名（bot 改名同步，SIGLA-2468；Bot API 9.3 起私聊可用 `message_thread_id`）。
   * https://core.telegram.org/bots/api#editforumtopic
   */
  editForumTopic(
    chatId: string,
    messageThreadId: number,
    name: string,
  ): Promise<TelegramTopicOutcome> {
    return this.topicCall("editForumTopic", {
      chat_id: chatId,
      message_thread_id: messageThreadId,
      // topic 名 1–128 字符
      name: name.slice(0, 128) || "Bot",
    });
  }

  /**
   * 删私聊里的 topic 及其中全部消息（删 bot 同步，SIGLA-2468；Bot API 9.3 起私聊可用）。
   * https://core.telegram.org/bots/api#deleteforumtopic
   */
  deleteForumTopic(chatId: string, messageThreadId: number): Promise<TelegramTopicOutcome> {
    return this.topicCall("deleteForumTopic", {
      chat_id: chatId,
      message_thread_id: messageThreadId,
    });
  }

  private async topicCall(
    method: "editForumTopic" | "deleteForumTopic",
    body: Record<string, unknown>,
  ): Promise<TelegramTopicOutcome> {
    let response: BotApiResponse;
    try {
      response = await this.post(method, body);
    } catch {
      return "failed";
    }
    if (response.status === 200 && OkResponseSchema.safeParse(safeJson(response.text)).success) {
      return "done";
    }
    if (response.status === 400 && TOPIC_MISSING.test(response.text)) return "topic_missing";
    return "failed";
  }

  /**
   * 改一条 bot 自己发过的消息的文字（审批卡结算后改成结论，SIGLA-2471）。`buttons` 缺省 = 撤掉整排按钮（显式发空的
   * `inline_keyboard`）。「内容没变」（400 message is not modified）也算 `done`；403 / chat not found 同 `sendMessage` 算 `blocked`。
   * https://core.telegram.org/bots/api#editmessagetext
   */
  async editMessageText(
    chatId: string,
    messageId: number,
    text: string,
    options: {
      readonly entities?: readonly TelegramEntity[];
      readonly buttons?: readonly { readonly text: string; readonly callbackData: string }[];
    } = {},
  ): Promise<"done" | "blocked" | "failed"> {
    let response: BotApiResponse;
    try {
      response = await this.post("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(options.entities === undefined || options.entities.length === 0
          ? {}
          : { entities: options.entities }),
        link_preview_options: { is_disabled: true },
        reply_markup: {
          inline_keyboard:
            options.buttons === undefined || options.buttons.length === 0
              ? []
              : [
                  options.buttons.map((button) => ({
                    text: button.text,
                    callback_data: button.callbackData,
                  })),
                ],
        },
      });
    } catch {
      return "failed";
    }
    if (response.status === 200 && OkResponseSchema.safeParse(safeJson(response.text)).success) {
      return "done";
    }
    if (response.status === 400 && /message is not modified/i.test(response.text)) return "done";
    if (response.status === 403) return "blocked";
    if (response.status === 400 && /chat not found/i.test(response.text)) return "blocked";
    return "failed";
  }

  /**
   * 应答一次按钮回调（客户端收到应答才停掉按钮上的转圈）；`text` = 顶部的一句提示（≤ 200 字符）。尽力而为：失败不抛。
   * https://core.telegram.org/bots/api#answercallbackquery
   */
  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    try {
      await this.post("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text === undefined ? {} : { text: text.slice(0, 200) }),
      });
    } catch {
      // 尽力而为
    }
  }
}

/** 边读边数，超过 `maxBytes` 即停（→ null）。 */
async function readBytesCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length") ?? "0") > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

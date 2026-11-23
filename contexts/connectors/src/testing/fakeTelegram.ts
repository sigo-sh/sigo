// Telegram Bot API 的 HTTP 替身（SIGLA-2400）：apps/bot 的 workerd 集成测（miniflare `outboundService`，按真实主机名
// `api.telegram.org` 拦截）与本地开发（`apps/bot/scripts/fake-telegram.mjs` 起成 HTTP 服务，bot 以 `TELEGRAM_API_BASE_URL` 指过来）共用。
// 只实现平台 bot 用到的 `sendMessage`、`answerCallbackQuery`、`createForumTopic`（Channel，SIGLA-2467）、`sendMessageDraft`（流式，
// SIGLA-2469）、`editForumTopic` / `deleteForumTopic`（topic 生命周期，SIGLA-2468）与 `editMessageText`（审批卡结算，SIGLA-2471），
// 形状照官方文档（https://core.telegram.org/bots/api#editmessagetext）：
// https://core.telegram.org/bots/api#sendmessage · https://core.telegram.org/bots/api#createforumtopic ·
// https://core.telegram.org/bots/api#sendmessagedraft · https://core.telegram.org/bots/api#editforumtopic ·
// https://core.telegram.org/bots/api#deleteforumtopic ·
// 语音下载的 `getFile` + `/file/bot<token>/<file_path>`（SIGLA-2474）：https://core.telegram.org/bots/api#getfile
// 发进不存在 / 已删的 topic（sendMessage / sendMessageDraft / editForumTopic）→ 400 `message thread not found`。
//
// - token 真校验（路径 `/bot<token>/sendMessage`，错 token → 401）；记下每个 chat 收到的消息（含 `link_preview_options`）；
// - 控制面（只在替身上存在）：`/__fake/<op>?chat=<chat_id>` —— POST reset · block（该 chat 拉黑 bot → 403；`?only=messages`
//   只让 sendMessage 回 403、草稿照收——模拟生成途中被拉黑）· fail（下一次回 500）·
//   GET messages（该 chat 收到的消息，带 `messageThreadId` / `entities` / `at`）· GET topics（该 chat 里建过的 topic）·
//   GET drafts（该 chat 收到的流式草稿）· POST delete_topic?thread=<id>（所有者在客户端删了这个 topic）· POST throttle?retry_after=<秒>[&only=buttons]（下一次 sendMessage——或只是下一条带按钮的——回 429 + `parameters.retry_after`，
//   GET throttled 读被限流的时刻）· GET callback_answers?id=<回调 id>（`answerCallbackQuery` 的应答文字，SIGLA-2471）。
// 另给集成测与本地脚本造「所有者在 Telegram 里点了 Start」的 update（`fakeTelegramStartUpdate`）。

export const FAKE_TELEGRAM_HOST = "api.telegram.org";
export const FAKE_TELEGRAM_BOT_TOKEN = "123456789:fake-telegram-bot-token";
export const FAKE_TELEGRAM_BOT_USERNAME = "sigla_test_bot";
export const FAKE_TELEGRAM_WEBHOOK_SECRET = "fake-telegram-webhook-secret";

/**
 * 替身语音（SIGLA-2474）：「音频」字节 = 这个开头 + 一行 JSON（`{ transcript }` 或 `{ fail: true }`），语音转写替身（apps/bot
 * `tests/fakeAi.js`）认这个开头把它当成转写结果。file_id 自带内容（base64url），替身无状态、两个进程都解得开。
 */
export const FAKE_VOICE_AUDIO_PREFIX = "SIGLA-FAKE-VOICE\n";
const FAKE_VOICE_FILE_PREFIX = "fakevoice.";

/** 一次 `sendMessageDraft`。 */
interface FakeDraft {
  draftId: number;
  text: string;
  entities: unknown[];
  messageThreadId: number | null;
  canStop: boolean;
  at: number;
}

interface FakeChat {
  blocked: boolean;
  /** 只有 sendMessage 回 403（草稿照收）。 */
  blockedMessages: boolean;
  failNext: boolean;
  /** 下一次 sendMessage 回 429 的 `retry_after`（秒）；null = 不限流。 */
  throttleNext: number | null;
  /** 限流只打带回调按钮的那一条（审批卡，review S1）。 */
  throttleButtonsOnly: boolean;
  /** 回过 429 的时刻（ms）。 */
  readonly throttled: number[];
  readonly drafts: FakeDraft[];
  readonly messages: {
    text: string;
    linkPreviewDisabled: boolean;
    messageId: number;
    /** 消息下的回调按钮（`reply_markup.inline_keyboard` 摊平）。 */
    buttons: { text: string; callbackData: string }[];
    /** 发进了哪个 topic；主聊天 = null。 */
    messageThreadId: number | null;
    /** 显式 entity（Channel 渲染）；没带 = []。 */
    entities: unknown[];
    /** 收到的时刻（ms）。 */
    at: number;
    /** 被 `editMessageText` 改过几次（审批卡结算，SIGLA-2471）。 */
    edits: number;
  }[];
  /** 还在的 topic。 */
  readonly topics: { name: string; messageThreadId: number }[];
  /** 删掉的 topic（bot 调 `deleteForumTopic` 或所有者在客户端删）。 */
  readonly deletedTopics: number[];
  /** topic 相关调用的流水（create / edit / delete）。 */
  readonly topicCalls: { method: string; messageThreadId: number; name: string | null }[];
}

const chats = new Map<string, FakeChat>();
/** `answerCallbackQuery` 的应答（按回调 id；与 chat 无关，Bot API 只带回调 id）。 */
const callbackAnswers: { callbackQueryId: string; text: string | null }[] = [];
let nextMessageId = 1000;
let nextThreadId = 500;

function chat(id: string): FakeChat {
  let found = chats.get(id);
  if (found === undefined) {
    found = {
      blocked: false,
      blockedMessages: false,
      failNext: false,
      throttleNext: null,
      throttleButtonsOnly: false,
      throttled: [],
      drafts: [],
      messages: [],
      topics: [],
      deletedTopics: [],
      topicCalls: [],
    };
    chats.set(id, found);
  }
  return found;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function handleFakeTelegramRequest(
  request: Request,
  options: {
    /** 本地 HTTP 服务：回环 origin 也当 Bot API。集成测不开（只认真实主机名）。 */
    readonly loopback?: boolean;
  } = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  const local =
    options.loopback === true && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.hostname !== FAKE_TELEGRAM_HOST && !local) return null;
  if (url.pathname.startsWith("/__fake/")) return control(url);
  const file = /^\/file\/bot([^/]+)\/voice\/([A-Za-z0-9_.-]+)\.oga$/.exec(url.pathname);
  if (file !== null) {
    const audio = file[1] === FAKE_TELEGRAM_BOT_TOKEN ? fakeVoiceAudio(file[2] ?? "") : null;
    return audio === null
      ? json(404, { ok: false, error_code: 404, description: "Not Found" })
      : new Response(audio, { status: 200, headers: { "content-type": "audio/ogg" } });
  }
  const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(url.pathname);
  if (match === null) return json(404, { ok: false, error_code: 404, description: "Not Found" });
  if (match[1] !== FAKE_TELEGRAM_BOT_TOKEN) {
    return json(401, { ok: false, error_code: 401, description: "Unauthorized" });
  }
  if (match[2] === "answerCallbackQuery" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const id = body?.["callback_query_id"];
    if (typeof id === "string") {
      const text = body?.["text"];
      callbackAnswers.push({ callbackQueryId: id, text: typeof text === "string" ? text : null });
    }
    return json(200, { ok: true, result: true });
  }
  if (match[2] === "editMessageText" && request.method === "POST") {
    return editMessageText(request);
  }
  if (match[2] === "createForumTopic" && request.method === "POST") {
    return createForumTopic(request);
  }
  if (match[2] === "getFile") return getFile(url);
  if (match[2] === "sendMessageDraft" && request.method === "POST") {
    return sendMessageDraft(request);
  }
  if (match[2] === "editForumTopic" && request.method === "POST") {
    return editForumTopic(request);
  }
  if (match[2] === "deleteForumTopic" && request.method === "POST") {
    return deleteForumTopic(request);
  }
  if (match[2] !== "sendMessage" || request.method !== "POST") {
    return json(404, { ok: false, error_code: 404, description: "Not Found: method not found" });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const chatId = body?.["chat_id"];
  const text = body?.["text"];
  if ((typeof chatId !== "string" && typeof chatId !== "number") || typeof text !== "string") {
    return json(400, {
      ok: false,
      error_code: 400,
      description: "Bad Request: message text is empty",
    });
  }
  const holder = chat(String(chatId));
  if (holder.failNext) {
    holder.failNext = false;
    return json(500, { ok: false, error_code: 500, description: "Internal Server Error" });
  }
  if (holder.blocked || holder.blockedMessages) {
    return json(403, {
      ok: false,
      error_code: 403,
      description: "Forbidden: bot was blocked by the user",
    });
  }
  if (holder.throttleNext !== null && (!holder.throttleButtonsOnly || buttonsOf(body).length > 0)) {
    const retryAfter = holder.throttleNext;
    holder.throttleNext = null;
    holder.throttled.push(Date.now());
    return json(429, {
      ok: false,
      error_code: 429,
      description: `Too Many Requests: retry after ${String(retryAfter)}`,
      parameters: { retry_after: retryAfter },
    });
  }
  if (!liveThread(holder, body?.["message_thread_id"])) return threadNotFound();
  const preview = body?.["link_preview_options"] as Record<string, unknown> | undefined;
  const buttons = buttonsOf(body);
  const thread = body?.["message_thread_id"];
  nextMessageId += 1;
  holder.messages.push({
    text,
    linkPreviewDisabled: preview?.["is_disabled"] === true,
    messageId: nextMessageId,
    buttons,
    messageThreadId: typeof thread === "number" ? thread : null,
    entities: Array.isArray(body?.["entities"]) ? (body["entities"] as unknown[]) : [],
    at: Date.now(),
    edits: 0,
  });
  return json(200, {
    ok: true,
    result: { message_id: nextMessageId, chat: { id: Number(chatId), type: "private" }, text },
  });
}

/** `reply_markup.inline_keyboard` 摊平成一排回调按钮。 */
function buttonsOf(body: Record<string, unknown> | null): { text: string; callbackData: string }[] {
  const keyboard = (body?.["reply_markup"] as { inline_keyboard?: unknown } | undefined)
    ?.inline_keyboard;
  return Array.isArray(keyboard)
    ? keyboard.flatMap((row: unknown) =>
        Array.isArray(row)
          ? row.flatMap((button: unknown) => {
              const item = button as Record<string, unknown>;
              return typeof item["text"] === "string" && typeof item["callback_data"] === "string"
                ? [{ text: item["text"], callbackData: item["callback_data"] }]
                : [];
            })
          : [],
      )
    : [];
}

/** 改 bot 发过的消息（https://core.telegram.org/bots/api#editmessagetext）：没带 `reply_markup` 按钮不动，带了按它换。 */
async function editMessageText(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const chatId = body?.["chat_id"];
  const messageId = body?.["message_id"];
  const text = body?.["text"];
  if (
    (typeof chatId !== "string" && typeof chatId !== "number") ||
    typeof messageId !== "number" ||
    typeof text !== "string"
  ) {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: bad edit" });
  }
  const holder = chat(String(chatId));
  if (holder.blocked) {
    return json(403, {
      ok: false,
      error_code: 403,
      description: "Forbidden: bot was blocked by the user",
    });
  }
  const message = holder.messages.find((item) => item.messageId === messageId);
  if (message === undefined) {
    return json(400, {
      ok: false,
      error_code: 400,
      description: "Bad Request: message to edit not found",
    });
  }
  const entities = Array.isArray(body?.["entities"]) ? (body["entities"] as unknown[]) : [];
  const buttons = body?.["reply_markup"] === undefined ? message.buttons : buttonsOf(body);
  if (
    message.text === text &&
    JSON.stringify(message.entities) === JSON.stringify(entities) &&
    JSON.stringify(message.buttons) === JSON.stringify(buttons)
  ) {
    return json(400, {
      ok: false,
      error_code: 400,
      description: "Bad Request: message is not modified",
    });
  }
  message.text = text;
  message.entities = entities;
  message.buttons = buttons;
  message.edits += 1;
  return json(200, { ok: true, result: { message_id: messageId, text } });
}

async function createForumTopic(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const chatId = body?.["chat_id"];
  const name = body?.["name"];
  if ((typeof chatId !== "string" && typeof chatId !== "number") || typeof name !== "string") {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: invalid name" });
  }
  const holder = chat(String(chatId));
  if (holder.blocked) {
    return json(403, {
      ok: false,
      error_code: 403,
      description: "Forbidden: bot was blocked by the user",
    });
  }
  nextThreadId += 1;
  holder.topics.push({ name, messageThreadId: nextThreadId });
  holder.topicCalls.push({ method: "createForumTopic", messageThreadId: nextThreadId, name });
  return json(200, {
    ok: true,
    result: { message_thread_id: nextThreadId, name, icon_color: 7322096 },
  });
}

/** `getFile`：只认替身语音的 file_id；`file_size` 默认是真实字节数，`fakeTelegramVoice({ fileSizeBytes })` 可以谎报更大。 */
function getFile(url: URL): Response {
  const fileId = url.searchParams.get("file_id") ?? "";
  const audio = fakeVoiceAudio(fileId);
  if (audio === null) {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: invalid file_id" });
  }
  // `fakevoice.<谎报大小>.<内容>`：中间段可省
  const parts = fileId.split(".");
  const declared = parts.length === 3 ? Number(parts[1]) : null;
  return json(200, {
    ok: true,
    result: {
      file_id: fileId,
      file_unique_id: `u${fileId.slice(-8)}`,
      file_size: declared ?? audio.byteLength,
      file_path: `voice/${fileId}.oga`,
    },
  });
}

/** 替身语音 file_id → 「音频」字节；不是替身语音 → null。 */
function fakeVoiceAudio(fileId: string): Uint8Array<ArrayBuffer> | null {
  if (!fileId.startsWith(FAKE_VOICE_FILE_PREFIX)) return null;
  const encoded = fileId.split(".").at(-1) ?? "";
  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function sendMessageDraft(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const chatId = body?.["chat_id"];
  const draftId = body?.["draft_id"];
  const text = body?.["text"] ?? "";
  if (
    (typeof chatId !== "string" && typeof chatId !== "number") ||
    typeof draftId !== "number" ||
    draftId === 0 ||
    typeof text !== "string"
  ) {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: invalid draft" });
  }
  const holder = chat(String(chatId));
  if (holder.blocked) {
    return json(403, {
      ok: false,
      error_code: 403,
      description: "Forbidden: bot was blocked by the user",
    });
  }
  const thread = body?.["message_thread_id"];
  if (!liveThread(holder, thread)) return threadNotFound();
  holder.drafts.push({
    draftId,
    text,
    entities: Array.isArray(body?.["entities"]) ? (body["entities"] as unknown[]) : [],
    messageThreadId: typeof thread === "number" ? thread : null,
    canStop: body?.["can_stop"] === true,
    at: Date.now(),
  });
  return json(200, { ok: true, result: true });
}

/** 没带 topic（主聊天）或 topic 还在。 */
function liveThread(holder: FakeChat, thread: unknown): boolean {
  return (
    thread === undefined ||
    thread === null ||
    holder.topics.some((topic) => topic.messageThreadId === thread)
  );
}

function threadNotFound(): Response {
  return json(400, {
    ok: false,
    error_code: 400,
    description: "Bad Request: message thread not found",
  });
}

async function topicRequest(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const chatId = body?.["chat_id"];
  const thread = body?.["message_thread_id"];
  if ((typeof chatId !== "string" && typeof chatId !== "number") || typeof thread !== "number") {
    return null;
  }
  return { holder: chat(String(chatId)), thread, body };
}

function removeTopic(holder: FakeChat, thread: number): void {
  const index = holder.topics.findIndex((topic) => topic.messageThreadId === thread);
  if (index >= 0) holder.topics.splice(index, 1);
  holder.deletedTopics.push(thread);
}

async function editForumTopic(request: Request): Promise<Response> {
  const parsed = await topicRequest(request);
  if (parsed === null) {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: invalid topic" });
  }
  const name = parsed.body?.["name"];
  parsed.holder.topicCalls.push({
    method: "editForumTopic",
    messageThreadId: parsed.thread,
    name: typeof name === "string" ? name : null,
  });
  const topic = parsed.holder.topics.find((item) => item.messageThreadId === parsed.thread);
  if (topic === undefined) return threadNotFound();
  if (typeof name === "string") topic.name = name;
  return json(200, { ok: true, result: true });
}

async function deleteForumTopic(request: Request): Promise<Response> {
  const parsed = await topicRequest(request);
  if (parsed === null) {
    return json(400, { ok: false, error_code: 400, description: "Bad Request: invalid topic" });
  }
  parsed.holder.topicCalls.push({
    method: "deleteForumTopic",
    messageThreadId: parsed.thread,
    name: null,
  });
  if (!parsed.holder.topics.some((item) => item.messageThreadId === parsed.thread)) {
    return threadNotFound();
  }
  removeTopic(parsed.holder, parsed.thread);
  return json(200, { ok: true, result: true });
}

function control(url: URL): Response {
  const id = url.searchParams.get("chat");
  if (id === null) return json(400, { error: "chat required" });
  const holder = chat(id);
  switch (url.pathname) {
    case "/__fake/reset":
      holder.blocked = false;
      holder.blockedMessages = false;
      holder.failNext = false;
      holder.throttleNext = null;
      holder.throttleButtonsOnly = false;
      holder.throttled.length = 0;
      holder.drafts.length = 0;
      holder.messages.length = 0;
      holder.topics.length = 0;
      holder.deletedTopics.length = 0;
      holder.topicCalls.length = 0;
      return json(200, { ok: true });
    case "/__fake/delete_topic":
      removeTopic(holder, Number(url.searchParams.get("thread")));
      return json(200, { ok: true });
    case "/__fake/throttle":
      holder.throttleNext = Number(url.searchParams.get("retry_after") ?? "1");
      holder.throttleButtonsOnly = url.searchParams.get("only") === "buttons";
      return json(200, { ok: true });
    case "/__fake/throttled":
      return json(200, { throttled: holder.throttled });
    case "/__fake/drafts":
      return json(200, { drafts: holder.drafts });
    case "/__fake/block":
      if (url.searchParams.get("only") === "messages") holder.blockedMessages = true;
      else holder.blocked = true;
      return json(200, { ok: true });
    case "/__fake/fail":
      holder.failNext = true;
      return json(200, { ok: true });
    case "/__fake/messages":
      return json(200, { messages: holder.messages });
    case "/__fake/callback_answers": {
      // 回调应答不带 chat：按回调 id 过滤（`id=`），缺省全给
      const id = url.searchParams.get("id");
      return json(200, {
        answers: callbackAnswers.filter((answer) => id === null || answer.callbackQueryId === id),
      });
    }
    case "/__fake/topics":
      return json(200, {
        topics: holder.topics,
        deleted: holder.deletedTopics,
        calls: holder.topicCalls,
      });
    default:
      return json(404, { error: "unknown control" });
  }
}

/**
 * 所有者在 Telegram 私聊里点了 Start（或发了别的话）时，Telegram 推给 webhook 的 update（https://core.telegram.org/bots/api#update）。
 */
export function fakeTelegramUpdate(input: {
  readonly chatId: number;
  /** 缺省 = 不带 `text`（只发媒体时）。 */
  readonly text?: string;
  readonly username?: string;
  readonly firstName?: string;
  readonly chatType?: "private" | "group" | "supergroup" | "channel";
  readonly updateId?: number;
  /** 私聊 topic（Channel，SIGLA-2467）；缺省 = 主聊天。 */
  readonly messageThreadId?: number;
  /** 发件人；缺省即 chat 本人。 */
  readonly fromId?: number;
  readonly fromBot?: boolean;
  /**
   * 盖在 message 上的其余字段（SIGLA-2470）：转发 `forward_origin`、外部引用 `external_reply` + `quote`、媒体 `photo` / `voice` 等，形状照
   * https://core.telegram.org/bots/api#message 。
   */
  readonly message?: Record<string, unknown>;
  readonly messageId?: number;
}): Record<string, unknown> {
  return {
    update_id: input.updateId ?? randomInt(),
    message: {
      message_id: input.messageId ?? randomInt(),
      date: unixSeconds(),
      chat: { id: input.chatId, type: input.chatType ?? "private" },
      ...(input.messageThreadId === undefined
        ? {}
        : { message_thread_id: input.messageThreadId, is_topic_message: true }),
      from: {
        id: input.fromId ?? input.chatId,
        is_bot: input.fromBot ?? false,
        first_name: input.firstName ?? "Trader",
        ...(input.username === undefined ? {} : { username: input.username }),
      },
      ...(input.text === undefined ? {} : { text: input.text }),
      ...input.message,
    },
  };
}

/** 一条转发来的消息（`forward_origin` 为频道帖，https://core.telegram.org/bots/api#messageoriginchannel）。 */
export function fakeTelegramForwardOrigin(title: string): Record<string, unknown> {
  return {
    forward_origin: {
      type: "channel",
      date: unixSeconds(),
      chat: { id: -1_000_000_000_000 - randomInt(), type: "channel", title },
      message_id: randomInt(),
    },
  };
}

/**
 * 所有者发的一条语音（盖进 `fakeTelegramUpdate({ message })`，https://core.telegram.org/bots/api#voice）：替身转写端口把它转成
 * `transcript`；`fail` = 转写失败；`fileSizeBytes` 让 `getFile` 谎报文件大小（测下载上限）。
 */
export function fakeTelegramVoice(
  input: ({ readonly transcript: string } | { readonly fail: true }) & {
    readonly durationSeconds?: number;
    readonly fileSizeBytes?: number;
  },
): Record<string, unknown> {
  const payload = "fail" in input ? { fail: true } : { transcript: input.transcript };
  const bytes = new TextEncoder().encode(FAKE_VOICE_AUDIO_PREFIX + JSON.stringify(payload));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const fileId = [
    "fakevoice",
    ...(input.fileSizeBytes === undefined ? [] : [String(input.fileSizeBytes)]),
    encoded,
  ].join(".");
  return {
    voice: {
      file_id: fileId,
      file_unique_id: `u${String(randomInt())}`,
      duration: input.durationSeconds ?? 4,
      mime_type: "audio/ogg",
      file_size: input.fileSizeBytes ?? bytes.byteLength,
    },
  };
}

/**
 * 所有者点了流式草稿上的停止（https://core.telegram.org/bots/api#messagegenerationstopped）：只带 chat、topic 与 `draft_id`，没有 `from`。
 */
export function fakeTelegramStopUpdate(input: {
  readonly chatId: number;
  readonly draftId: number;
  readonly messageThreadId?: number;
  readonly chatType?: "private" | "group" | "supergroup";
}): Record<string, unknown> {
  return {
    update_id: randomInt(),
    stopped_message_generation: {
      chat: { id: input.chatId, type: input.chatType ?? "private" },
      ...(input.messageThreadId === undefined ? {} : { message_thread_id: input.messageThreadId }),
      // 线上 Telegram 发的是十进制字符串（文档写 Integer，testnet 2026-11-18 实测，SIGLA-2478），替身照真实形状发
      draft_id: String(input.draftId),
    },
  };
}

/** 私聊里点了消息下的回调按钮（https://core.telegram.org/bots/api#callbackquery）。 */
export function fakeTelegramCallbackUpdate(input: {
  readonly chatId: number;
  readonly data: string;
  /** 点按钮的人；缺省即 chat 本人。 */
  readonly fromId?: number;
  /** 按钮挂在哪条消息上（审批卡，SIGLA-2471）；缺省随机。 */
  readonly messageId?: number;
  /** 缺省随机；重放同一 update 时给定。 */
  readonly updateId?: number;
  readonly callbackQueryId?: string;
}): Record<string, unknown> {
  return {
    update_id: input.updateId ?? randomInt(),
    callback_query: {
      id: input.callbackQueryId ?? String(randomInt()),
      from: { id: input.fromId ?? input.chatId, is_bot: false, first_name: "Trader" },
      message: {
        message_id: input.messageId ?? randomInt(),
        date: unixSeconds(),
        chat: { id: input.chatId, type: "private" },
        text: "receipt",
      },
      chat_instance: String(randomInt()),
      data: input.data,
    },
  };
}

/**
 * 私聊里平台 bot 的成员状态变了（SIGLA-2473）：`kicked` = 所有者拉黑了 bot，`member` = 解除拉黑
 *（https://core.telegram.org/bots/api#chatmemberupdated）。
 */
export function fakeTelegramMemberUpdate(input: {
  readonly chatId: number;
  readonly status: "kicked" | "member";
  readonly updateId?: number;
}): Record<string, unknown> {
  const bot = {
    id: 123_456_789,
    is_bot: true,
    first_name: "Sigla",
    username: FAKE_TELEGRAM_BOT_USERNAME,
  };
  return {
    update_id: input.updateId ?? randomInt(),
    my_chat_member: {
      chat: { id: input.chatId, type: "private" },
      from: { id: input.chatId, is_bot: false, first_name: "Trader" },
      date: unixSeconds(),
      old_chat_member: { status: input.status === "kicked" ? "member" : "kicked", user: bot },
      new_chat_member: { status: input.status, user: bot },
    },
  };
}

/** 随机正整数（update / message id 用；非金融值，不走 Math 取整）。 */
function randomInt(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
}

/** 当前 Unix 秒（Telegram `date` 字段）。 */
function unixSeconds(): number {
  const now = Date.now();
  return (now - (now % 1000)) / 1000;
}

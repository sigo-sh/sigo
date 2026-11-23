import { Hono } from "hono";

import {
  parseTelegramUpdate,
  type TelegramLinkCodec,
  type TelegramUpdate,
} from "@sigla/bot/server";
import {
  CHANNEL_RATE_LIMIT_RETRY,
  connectorLogLine,
  parseTelegramStart,
  parseTelegramStopCallback,
  telegramAccountLabel,
  TelegramBotApi,
} from "@sigla/connectors/server";

import type { BotEnv } from "../../app";
import type { Env } from "../../bindings";
import { telegramIdentityName } from "../../channel/TelegramIdentity";
import { methodGate } from "../../http";
import type { ChannelApprovalOutcome } from "../../owner/ownerChannel";
import { readChannelLimits } from "../../platform/botConfig";
import { readTelegramBotConfig, readTelegramWebhookSecret } from "../../platform/telegram";

/** 绑定连接的载荷编解码归 connectors（核心的 update 分类只认端口）。 */
const TELEGRAM_LINK_CODEC: TelegramLinkCodec = {
  parseStart: parseTelegramStart,
  parseStopCallback: parseTelegramStopCallback,
  accountLabel: telegramAccountLabel,
};

// Telegram 平台 bot 的 webhook（SIGLA-2400，ADR-0291 §3.5 / ADR-0295 §7 / ADR-0306 §8）。公开路由：Telegram 服务器推 update 进来，不带会话。
// wire 解码全在 `@sigla/bot` 的 `parseTelegramUpdate`（review T1），这里只核 secret、按 `kind` 路由：
// - 先核 `X-Telegram-Bot-Api-Secret-Token`（`setWebhook` 时设的 secret token，常量时间比较）：不对 → 401，什么都不动；
// - `link_start` / `link_stop`：绑定 `/start <payload>` 与回执 Disconnect，按 payload / 回调里的所有者 id 进所有者 DO；
// - 入站消息（文本 / 不支持的媒体 / 语音）：先过每身份限流（`ratelimits` 硬顶 + 身份 DO 里 KV 可调的那层，超限这一分钟只提示一次），再按
//   `from.id` 查身份索引 DO → 所有者 DO（按 `update_id` 去重）；查不到 / 身份停用回一句固定话术（按 `from.id` 每小时至多一次）；
// - `blocked`：私聊里 `my_chat_member` 变 kicked → 所有者 DO 停用身份、连接转 `needs_reauth`；
// - `approval_callback`：按 `from.id` 查身份索引 → 所有者 DO 核身份 / 去重 / 卡归属 / 分档 / 待定 / 按钮有效期后以结算端 `telegram` 答卡；
//   不论成败（含所有者 DO 抛错）都 `answerCallbackQuery` 回一句结论（https://core.telegram.org/bots/api#answercallbackquery，review S7）；
// - `stop_generation`：流式草稿上的停止按 `chat.id` 查身份索引 → 所有者 DO 取消那一轮；
// - 立即回 200（核过 secret 之后，§8）：所有者 DO 的慢路径在 DO 后台做；这里的固定话术也挂 `waitUntil`，不拖住应答。Telegram 对非 2xx
//   会重投同一 update，没必要。https://core.telegram.org/bots/api#setwebhook · https://core.telegram.org/bots/api#update

/** update 的体积上限：一条 `/start` 远小于它，超了不读。 */
const MAX_UPDATE_BYTES = 64 * 1024;

function sameSecret(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

/** 审批按钮的结论：所有者 DO 的结论，加上没进所有者 DO 的两种（身份索引查不到 / DO 出错）。 */
type ApprovalAnswer = ChannelApprovalOutcome | "owner_inactive" | "error";

// Telegram 侧话术是英文：ADR-0306 没定 Channel v1 的语言，bot Worker 也没有 i18n（同 Channel 其余话术、审批卡）。按 Telegram
// `from.language_code` 本地化另开票（review T7）。
const NOT_CONNECTED = "This Telegram account isn't connected to Sigla.";

/** 审批按钮的应答（≤ 200 字符）：结算了说结论，没执行说清为什么。按结论穷尽（review T2）。 */
const APPROVAL_ANSWERS = {
  approved: "Approved. Done.",
  failed: "Approved, but it didn't go through. Open Sigla for details.",
  declined: "Declined. Nothing was done.",
  not_pending: "This was already handled.",
  duplicate: "This was already handled.",
  expired: "Too late to approve here. Decide in the Sigla app.",
  back_to_app: "This needs the Sigla app. Open it there to decide.",
  to_phone: "This needs your phone. Confirm it in the Sigla app on your phone.",
  not_found: "This request isn't available here.",
  suspended:
    "Sigla paused this chat because the bot was blocked. Reconnect Telegram from the Connections page in the Sigla app.",
  owner_inactive: "Sigla can't act on this right now. Open the Sigla app.",
  rejected_identity: NOT_CONNECTED,
  unbound: NOT_CONNECTED,
  error: "Something went wrong. Try again, or decide in the Sigla app.",
} as const satisfies Record<ApprovalAnswer, string>;

const UNBOUND_REPLY =
  "This Telegram account isn't connected to Sigla. Connect it from the Connections page in the Sigla app first.";
const SUSPENDED_REPLY =
  "Sigla paused this chat because the bot was blocked. Reconnect Telegram from the Connections page in the Sigla app to keep chatting.";
const THROTTLED_REPLY =
  "You're sending messages faster than your bots can take them. Wait a minute, then try again.";

/** Worker 直接发的 Bot API 客户端（与所有者 DO 同一套 429 退避）；没配平台 bot → null。 */
function botApi(env: Env): TelegramBotApi | null {
  const config = readTelegramBotConfig(env);
  return config === null
    ? null
    : new TelegramBotApi(config, (input, init) => fetch(input, init), {
        rateLimitRetry: CHANNEL_RATE_LIMIT_RETRY,
      });
}

/** 发一句固定话术（Worker 直接发，不进所有者 DO）；发不出去就算了。 */
async function sendFixedReply(
  env: Env,
  chatId: string,
  text: string,
  messageThreadId: number | null,
): Promise<void> {
  await botApi(env)
    ?.sendMessage(chatId, text, messageThreadId === null ? {} : { messageThreadId })
    .catch(() => undefined);
}

/** 把应答之后再做的活挂到 Worker 上（`waitUntil`）。 */
type Later = (work: Promise<void>) => void;

/** 私聊里的所有者消息（文本 / 不支持的媒体 / 语音）：限流 → 身份索引 → 所有者 DO；查不到 / 停用回固定话术（每小时至多一次）。 */
async function receiveMessage(
  env: Env,
  later: Later,
  inbound: Extract<TelegramUpdate, { kind: "private_text" | "unsupported_media" | "voice" }>,
): Promise<void> {
  const index = env.TELEGRAM_IDENTITY.getByName(telegramIdentityName(inbound.fromId));
  const edge = await env.TELEGRAM_IDENTITY_LIMITER.limit({ key: inbound.fromId });
  const gate = await index.inbound({
    perMinute: (await readChannelLimits(env.BOT_CONFIG)).telegramMessagesPerMinute,
    edgeExceeded: !edge.success,
  });
  let outcome: string;
  if (gate.kind === "unbound") {
    outcome = "unbound";
    if (gate.hint) later(sendFixedReply(env, inbound.chatId, UNBOUND_REPLY, null));
  } else if (gate.kind === "throttled") {
    outcome = "throttled";
    if (gate.hint) {
      later(sendFixedReply(env, inbound.chatId, THROTTLED_REPLY, inbound.messageThreadId));
    }
  } else {
    const address = {
      updateId: inbound.updateId,
      fromId: inbound.fromId,
      chatId: inbound.chatId,
      messageThreadId: inbound.messageThreadId,
    };
    const owner = env.BOT_OWNER.getByName(gate.ownerId);
    const delivered =
      inbound.kind === "unsupported_media"
        ? await owner.channel().receiveTelegramUnsupported(address)
        : inbound.kind === "voice"
          ? await owner.channel().receiveTelegramVoice({
              ...address,
              fileId: inbound.fileId,
              durationSeconds: inbound.durationSeconds,
            })
          : await owner.channel().receiveTelegramText({
              ...address,
              messageId: inbound.messageId,
              text: inbound.text,
              untrusted: inbound.untrusted,
            });
    outcome = delivered;
    if (
      (delivered === "unbound" || delivered === "rejected_identity" || delivered === "suspended") &&
      (await index.unboundHint())
    ) {
      later(
        sendFixedReply(
          env,
          inbound.chatId,
          delivered === "suspended" ? SUSPENDED_REPLY : UNBOUND_REPLY,
          null,
        ),
      );
    }
  }
  console.log(
    connectorLogLine("telegram_inbound", {
      connector: "telegram",
      result: outcome,
      ...(gate.kind === "unbound" ? {} : { user_id: gate.ownerId }),
    }),
  );
}

/** 私聊里拉黑了平台 bot：没绑的不管；绑了的交给所有者 DO 停用身份。 */
async function receiveBlocked(
  env: Env,
  blocked: Extract<TelegramUpdate, { kind: "blocked" }>,
): Promise<void> {
  const ownerId = await env.TELEGRAM_IDENTITY.getByName(
    telegramIdentityName(blocked.fromId),
  ).ownerOf();
  if (ownerId === null) return;
  const outcome = await env.BOT_OWNER.getByName(ownerId).channel().telegramBlocked({
    updateId: blocked.updateId,
    chatId: blocked.chatId,
  });
  console.log(
    connectorLogLine("telegram_blocked", {
      user_id: ownerId,
      connector: "telegram",
      result: outcome,
    }),
  );
}

/**
 * 所有者点了审批卡上的批准 / 拒绝（SIGLA-2471）：按 `from.id` 查身份索引 → 所有者 DO 结算；查不到身份 / 不是私聊真人 → 不进任何所有者 DO。
 * 不论结果（含所有者 DO 抛错）都应答回调，客户端才停掉按钮上的转圈（review S7）。
 */
async function answerApproval(
  env: Env,
  callback: Extract<TelegramUpdate, { kind: "approval_callback" }>,
): Promise<void> {
  let ownerId: string | null = null;
  let outcome: ApprovalAnswer = "error";
  try {
    ownerId = callback.eligible
      ? await env.TELEGRAM_IDENTITY.getByName(
          telegramIdentityName(callback.address.fromId),
        ).ownerOf()
      : null;
    outcome =
      ownerId === null
        ? "unbound"
        : await env.BOT_OWNER.getByName(ownerId)
            .channel()
            .answerTelegramApproval({
              ...callback.address,
              approvalId: callback.approvalId,
              approved: callback.approved,
            });
  } catch {
    // 所有者 DO 出错：照样应答（下面的 finally），回 200——Telegram 重投同一个回调也只会被去重或再错一次
    console.error(connectorLogLine("telegram_approval_failed", { connector: "telegram" }));
  } finally {
    await botApi(env)?.answerCallbackQuery(callback.callbackQueryId, APPROVAL_ANSWERS[outcome]);
    console.log(
      connectorLogLine("telegram_approval", {
        connector: "telegram",
        result: outcome,
        ...(ownerId === null ? {} : { user_id: ownerId }),
      }),
    );
  }
}

/**
 * 所有者点了流式草稿上的停止（SIGLA-2469）：update 没有 `from`，私聊 `chat.id` 即对方 user id，按它查身份索引 → 所有者 DO 取消那一轮。
 * 查不到身份就忽略（不回话术：停止不是对话）。
 */
async function stopGeneration(
  env: Env,
  inbound: Extract<TelegramUpdate, { kind: "stop_generation" }>,
): Promise<void> {
  const ownerId = await env.TELEGRAM_IDENTITY.getByName(
    telegramIdentityName(inbound.chatId),
  ).ownerOf();
  const outcome =
    ownerId === null
      ? "unbound"
      : await env.BOT_OWNER.getByName(ownerId).channel().stopTelegramGeneration({
          chatId: inbound.chatId,
          messageThreadId: inbound.messageThreadId,
          draftId: inbound.draftId,
        });
  console.log(
    connectorLogLine("telegram_stop_generation", {
      connector: "telegram",
      result: outcome,
      ...(ownerId === null ? {} : { user_id: ownerId }),
    }),
  );
}

async function linkStart(
  env: Env,
  start: Extract<TelegramUpdate, { kind: "link_start" }>,
): Promise<void> {
  const outcome = await env.BOT_OWNER.getByName(start.ownerId)
    .connectors()
    .completeTelegramLink(start);
  console.log(
    connectorLogLine("telegram_link", {
      user_id: start.ownerId,
      connector: "telegram",
      result: outcome,
    }),
  );
}

async function linkStop(
  env: Env,
  stop: Extract<TelegramUpdate, { kind: "link_stop" }>,
): Promise<void> {
  const outcome = await env.BOT_OWNER.getByName(stop.ownerId).connectors().stopTelegramLink(stop);
  console.log(
    connectorLogLine("telegram_stop", {
      user_id: stop.ownerId,
      connector: "telegram",
      result: outcome,
    }),
  );
}

/** 按 update 的种类分发。 */
async function dispatch(env: Env, later: Later, update: TelegramUpdate): Promise<void> {
  switch (update.kind) {
    case "blocked":
      return receiveBlocked(env, update);
    case "approval_callback":
      return answerApproval(env, update);
    case "link_stop":
      return linkStop(env, update);
    case "link_start":
      return linkStart(env, update);
    // 没带合法载荷的 `/start` 与 `/help` 同样进所有者 DO：已绑定回 bot 列表（SIGLA-2468），未绑定回固定话术
    case "private_text":
    case "unsupported_media":
    case "voice":
      return receiveMessage(env, later, update);
    case "stop_generation":
      return stopGeneration(env, update);
    case "ignored":
      return;
  }
}

export const telegramRoutes = new Hono<BotEnv>().all(
  "/telegram/webhook",
  methodGate("POST"),
  async (c) => {
    const expected = readTelegramWebhookSecret(c.env);
    const presented = c.req.header("x-telegram-bot-api-secret-token") ?? "";
    if (expected === null || !sameSecret(presented, expected)) {
      console.warn(connectorLogLine("telegram_webhook_rejected", { connector: "telegram" }));
      return c.json({ error: "UNAUTHORIZED" }, 401);
    }
    const declared = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_UPDATE_BYTES) return c.json({ ok: true });
    const raw = await c.req.text();
    if (raw.length > MAX_UPDATE_BYTES) return c.json({ ok: true });
    let update: unknown;
    try {
      update = JSON.parse(raw) as unknown;
    } catch {
      return c.json({ ok: true });
    }
    await dispatch(
      c.env,
      (work) => c.executionCtx.waitUntil(work),
      parseTelegramUpdate(update, TELEGRAM_LINK_CODEC),
    );
    return c.json({ ok: true });
  },
);

// 本地 Telegram Bot API 替身（SIGLA-2400）：把 `@sigla/bot/testing` 的 `sendMessage` 替身起成一个 HTTP 服务，并能模拟「所有者在 Telegram 里
// 点了 Start」，供本地 bot 跑通「绑定 Telegram → bot 给自己发消息」（真 Telegram 只在 staging 验）。
//
//   pnpm exec tsx scripts/fake-telegram.mjs          # 默认 127.0.0.1:8796（tsx：要 import 工作区 TS）
//
// bot 本地起时带（只认 SIGLA_ENV=local，部署环境带了 TELEGRAM_API_BASE_URL 即按未配置处理）：
//   --var TELEGRAM_API_BASE_URL:http://127.0.0.1:8796
//   --var TELEGRAM_BOT_TOKEN:123456789:fake-telegram-bot-token
//   --var TELEGRAM_WEBHOOK_SECRET:fake-telegram-webhook-secret
//
// 模拟点 Start：把页面上的绑定链接 `https://t.me/<bot>?start=<payload>` 的 payload 交给
//   curl -X POST "http://127.0.0.1:8796/__fake/start?payload=<payload>&chat=424242&username=trader"
// 替身按 Telegram 的形状把 update 推给 bot 的 webhook（`FAKE_TELEGRAM_WEBHOOK_URL`，缺省 http://127.0.0.1:8788/v1/telegram/webhook），
// 带 webhook secret token。同一入口带 `text=<文本>&thread=<message_thread_id>` = 所有者在某个 bot 的 topic 里发了一句话（Channel，
// SIGLA-2467）；建过的 topic：`curl "http://127.0.0.1:8796/__fake/topics?chat=424242"`。看 bot 发来的消息：`curl "http://127.0.0.1:8796/__fake/messages?chat=424242"`；
// 转发 / 外部引用（SIGLA-2470）：再带 `forward=<频道名>`（整条是转发来的频道帖）或 `quote=<引文>&quoteFrom=<频道名>`（所有者的 text 回复了
// 别处频道的一条消息并引用一段）；`photo=1` = 发了一张图（`text` 当图注）；`voice=<转写稿>&duration=<秒>` = 发了一条语音（SIGLA-2474，
// 替身把转写稿编进「音频」，`getFile` 与下载都由本替身应答；本地没绑 Workers AI，转写会回「转写不了」，见 README「Channel」）。
// 模拟拉黑：`curl -X POST "http://127.0.0.1:8796/__fake/block?chat=424242"`。
// 流式草稿（SIGLA-2469）：`curl "http://127.0.0.1:8796/__fake/drafts?chat=424242"`；模拟点草稿上的停止：
//   curl -X POST "http://127.0.0.1:8796/__fake/stop?chat=424242&thread=<message_thread_id>&draft=<draft_id>"
// 下一次 sendMessage 回 429：`curl -X POST "http://127.0.0.1:8796/__fake/throttle?chat=424242&retry_after=2"`。
// 模拟所有者在客户端删了某个 topic（SIGLA-2468，下次发往它会 400 → bot 重建）：
//   curl -X POST "http://127.0.0.1:8796/__fake/delete_topic?chat=424242&thread=<message_thread_id>"
// 审批卡（SIGLA-2471）：点卡上的按钮（`data` 照抄 `/__fake/messages` 里那条消息的 `buttons[].callbackData`，如 `apv:y:<审批 id>`）：
//   curl -X POST "http://127.0.0.1:8796/__fake/click?chat=424242&message=<message_id>&data=apv:y:<approval_id>"
// 回调应答：`curl "http://127.0.0.1:8796/__fake/callback_answers?chat=424242"`。
import { createServer } from "node:http";

import {
  FAKE_TELEGRAM_WEBHOOK_SECRET,
  fakeTelegramCallbackUpdate,
  fakeTelegramForwardOrigin,
  fakeTelegramStopUpdate,
  fakeTelegramUpdate,
  fakeTelegramVoice,
  handleFakeTelegramRequest,
} from "@sigla/bot/testing";

const port = Number(process.env.FAKE_TELEGRAM_PORT ?? "8796");
const webhook =
  process.env.FAKE_TELEGRAM_WEBHOOK_URL ?? "http://127.0.0.1:8788/v1/telegram/webhook";

async function pressStart(url) {
  const payload = url.searchParams.get("payload") ?? "";
  const chatId = Number(url.searchParams.get("chat") ?? "424242");
  const username = url.searchParams.get("username") ?? undefined;
  const text = url.searchParams.get("text") ?? `/start ${payload}`;
  const thread = Number(url.searchParams.get("thread") ?? "");
  const forward = url.searchParams.get("forward");
  const quote = url.searchParams.get("quote");
  const photo = url.searchParams.get("photo") === "1";
  const voice = url.searchParams.get("voice");
  const message = {
    ...(voice === null
      ? {}
      : fakeTelegramVoice({
          transcript: voice,
          durationSeconds: Number(url.searchParams.get("duration") ?? "4"),
        })),
    ...(forward === null ? {} : fakeTelegramForwardOrigin(forward)),
    ...(quote === null
      ? {}
      : {
          external_reply: {
            origin: {
              type: "channel",
              date: Math.floor(Date.now() / 1000),
              chat: {
                id: -1_001_234_567,
                type: "channel",
                title: url.searchParams.get("quoteFrom") ?? "Channel",
              },
              message_id: 42,
            },
          },
          quote: { text: quote, position: 0 },
        }),
    ...(photo
      ? {
          photo: [{ file_id: "fake-photo", file_unique_id: "fake", width: 90, height: 90 }],
          caption: text,
        }
      : {}),
  };
  const response = await fetch(webhook, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": FAKE_TELEGRAM_WEBHOOK_SECRET,
    },
    body: JSON.stringify(
      fakeTelegramUpdate({
        chatId,
        ...(photo || voice !== null ? {} : { text }),
        username,
        message,
        ...(Number.isSafeInteger(thread) && thread > 0 ? { messageThreadId: thread } : {}),
      }),
    ),
  });
  return new Response(JSON.stringify({ webhookStatus: response.status }), {
    headers: { "content-type": "application/json" },
  });
}

/** 所有者点了草稿上的停止（`stopped_message_generation`，SIGLA-2469）。 */
async function pressStop(url) {
  const thread = Number(url.searchParams.get("thread") ?? "");
  const response = await fetch(webhook, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": FAKE_TELEGRAM_WEBHOOK_SECRET,
    },
    body: JSON.stringify(
      fakeTelegramStopUpdate({
        chatId: Number(url.searchParams.get("chat") ?? "424242"),
        draftId: Number(url.searchParams.get("draft") ?? "0"),
        ...(Number.isSafeInteger(thread) && thread > 0 ? { messageThreadId: thread } : {}),
      }),
    ),
  });
  return new Response(JSON.stringify({ webhookStatus: response.status }), {
    headers: { "content-type": "application/json" },
  });
}

/** 所有者点了某条消息下的回调按钮（审批卡，SIGLA-2471）。 */
async function pressButton(url) {
  const update = fakeTelegramCallbackUpdate({
    chatId: Number(url.searchParams.get("chat") ?? "424242"),
    messageId: Number(url.searchParams.get("message") ?? "0"),
    data: url.searchParams.get("data") ?? "",
  });
  const response = await fetch(webhook, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": FAKE_TELEGRAM_WEBHOOK_SECRET,
    },
    body: JSON.stringify(update),
  });
  return new Response(
    JSON.stringify({ webhookStatus: response.status, callbackQueryId: update.callback_query.id }),
    { headers: { "content-type": "application/json" } },
  );
}

const server = createServer(async (incoming, outgoing) => {
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const url = new URL(`http://127.0.0.1:${port}${incoming.url ?? "/"}`);
  const request = new Request(url, {
    method: incoming.method,
    headers: Object.fromEntries(
      Object.entries(incoming.headers).filter(([, value]) => typeof value === "string"),
    ),
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  const response =
    url.pathname === "/__fake/start"
      ? await pressStart(url)
      : url.pathname === "/__fake/stop"
        ? await pressStop(url)
        : url.pathname === "/__fake/click"
          ? await pressButton(url)
          : ((await handleFakeTelegramRequest(request, { loopback: true })) ??
            new Response("not found", { status: 404 }));
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`fake Telegram Bot API on http://127.0.0.1:${port}`);
});

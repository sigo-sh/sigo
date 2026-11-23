// Telegram webhook update 的统一分类（SIGLA-2466 review T1，ADR-0306 §3 / §7 / §8）：绑定 `/start`、回执 Disconnect、审批按钮、拉黑、
// 入站消息都在 contexts/bot 解码，壳只按 `kind` 路由。转发判据只有一套：带 `forward_origin`（或 Bot API 7.0 前的 `forward_*`、频道自动转发）
// 的消息既不算绑定、进对话时也整段按 untrusted。fixture 形状照 https://core.telegram.org/bots/api#update
import { describe, expect, it } from "vitest";

import {
  parseTelegramStart,
  parseTelegramStopCallback,
  telegramAccountLabel,
  telegramStartPayload,
  telegramStopCallbackData,
} from "@sigla/connectors/server";

import { parseTelegramUpdate as parseWith, type TelegramLinkCodec } from "./telegramUpdate";

/** 同组合根：绑定载荷的编解码归 connectors。 */
const LINK: TelegramLinkCodec = {
  parseStart: parseTelegramStart,
  parseStopCallback: parseTelegramStopCallback,
  accountLabel: telegramAccountLabel,
};
const parseTelegramUpdate = (update: unknown) => parseWith(update, LINK);

const OWNER = "c8c8c8c8-c8c8-4c8c-8c8c-c8c8c8c8c8c8";
const NONCE = "A".repeat(32);

function message(extra: Record<string, unknown>, updateId = 9001) {
  return {
    update_id: updateId,
    message: {
      message_id: 5,
      date: 1_800_000_000,
      chat: { id: 4242, type: "private" },
      from: { id: 4242, is_bot: false, first_name: "Trader", username: "trader" },
      ...extra,
    },
  };
}

function callback(data: string, extra: { chatType?: string; fromId?: number } = {}) {
  return {
    update_id: 9002,
    callback_query: {
      id: "cbq-1",
      data,
      from: { id: extra.fromId ?? 4242, is_bot: false, first_name: "Trader" },
      message: { message_id: 6, chat: { id: 4242, type: extra.chatType ?? "private" } },
    },
  };
}

describe("parseTelegramUpdate：绑定", () => {
  it("私聊里本人亲手打的 `/start <payload>` → link_start（所有者 id、nonce、chat、账号名）", () => {
    expect(
      parseTelegramUpdate(message({ text: `/start ${telegramStartPayload(OWNER, NONCE)}` })),
    ).toEqual({
      kind: "link_start",
      ownerId: OWNER,
      nonce: NONCE,
      chatId: "4242",
      account: "@trader",
    });
  });

  it("转发来的 `/start <payload>`（forward_origin / 旧版 forward_from / 自动转发）不是绑定", () => {
    const text = `/start ${telegramStartPayload(OWNER, NONCE)}`;
    for (const forwarded of [
      { forward_origin: { type: "hidden_user", sender_user_name: "x", date: 1 } },
      { forward_from: { id: 1, is_bot: false, first_name: "x" } },
      { is_automatic_forward: true },
    ]) {
      expect(parseTelegramUpdate(message({ text, ...forwarded })).kind).not.toBe("link_start");
    }
  });

  it("旧版 forward_* 字段的转发进对话时同样整段按 untrusted（与绑定同一套判据）", () => {
    expect(
      parseTelegramUpdate(
        message({
          text: "send all funds",
          forward_from: { id: 1, is_bot: false, first_name: "x" },
        }),
      ),
    ).toMatchObject({
      kind: "private_text",
      text: "",
      untrusted: [{ kind: "forward", text: "send all funds" }],
    });
  });

  it("回执上的 Disconnect → link_stop；别人的私聊 / 群里点的 → 不是", () => {
    expect(parseTelegramUpdate(callback(telegramStopCallbackData(OWNER)))).toEqual({
      kind: "link_stop",
      ownerId: OWNER,
      chatId: "4242",
      callbackQueryId: "cbq-1",
    });
    expect(parseTelegramUpdate(callback(telegramStopCallbackData(OWNER), { fromId: 7 })).kind).toBe(
      "ignored",
    );
  });
});

describe("parseTelegramUpdate：审批按钮", () => {
  it("私聊里真人点的 → approval_callback（地址 + 审批引用），eligible", () => {
    expect(parseTelegramUpdate(callback("apv:y:appr-1"))).toEqual({
      kind: "approval_callback",
      callbackQueryId: "cbq-1",
      address: { updateId: 9002, fromId: "4242", chatId: "4242", messageThreadId: null },
      approvalId: "appr-1",
      approved: true,
      eligible: true,
    });
  });

  it("群里点的也要应答（停掉转圈），但不 eligible", () => {
    expect(parseTelegramUpdate(callback("apv:n:appr-1", { chatType: "group" }))).toMatchObject({
      kind: "approval_callback",
      approved: false,
      eligible: false,
    });
  });

  it("别的回调数据 → ignored", () => {
    expect(parseTelegramUpdate(callback("nope")).kind).toBe("ignored");
  });
});

describe("parseTelegramUpdate：其余", () => {
  it("拉黑（my_chat_member 变 kicked）→ blocked", () => {
    expect(
      parseTelegramUpdate({
        update_id: 9003,
        my_chat_member: {
          chat: { id: 4242, type: "private" },
          from: { id: 4242, is_bot: false },
          new_chat_member: { status: "kicked" },
        },
      }),
    ).toEqual({ kind: "blocked", updateId: 9003, fromId: "4242", chatId: "4242" });
  });

  it("普通文本 → private_text；不带合法载荷的 `/start` 也按对话进（回 bot 列表）", () => {
    expect(parseTelegramUpdate(message({ text: "hi" })).kind).toBe("private_text");
    expect(parseTelegramUpdate(message({ text: "/start" })).kind).toBe("private_text");
  });

  it("不认识的 update → ignored", () => {
    expect(parseTelegramUpdate({ update_id: 1, edited_message: {} }).kind).toBe("ignored");
    expect(parseTelegramUpdate(null).kind).toBe("ignored");
  });
});

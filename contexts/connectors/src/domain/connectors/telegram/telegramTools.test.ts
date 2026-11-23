// Telegram 绑定链接与 `/start` 解析（SIGLA-2400）：payload = 所有者 id 去横杠 32 hex + 32 位 nonce，正好 64 字符（Telegram deep link
// 参数上限）；只认私聊里恰为 `/start <payload>` 的文本。
import { describe, expect, it } from "vitest";

import {
  parseTelegramStart,
  SendMessageInputSchema,
  TELEGRAM_MESSAGE_MAX,
  telegramAccountLabel,
  telegramLinkUrl,
  telegramStartPayload,
} from "./telegramTools";

const OWNER = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const NONCE = "abcdefghijklmnopqrstuvwxyz012_-9";

describe("telegramStartPayload / parseTelegramStart", () => {
  it("往返：64 字符 payload，解出所有者 id 与 nonce", () => {
    const payload = telegramStartPayload(OWNER, NONCE);
    expect(payload).toHaveLength(64);
    expect(telegramLinkUrl("sigla_testnet_bot", payload)).toBe(
      `https://t.me/sigla_testnet_bot?start=${payload}`,
    );
    expect(parseTelegramStart(`/start ${payload}`)).toEqual({ ownerId: OWNER, nonce: NONCE });
  });

  it("不是恰好 `/start <payload>` 的一律 null", () => {
    const payload = telegramStartPayload(OWNER, NONCE);
    expect(parseTelegramStart("/start")).toBeNull();
    expect(parseTelegramStart(`hello /start ${payload}`)).toBeNull();
    expect(parseTelegramStart(`/start ${payload}x`)).toBeNull();
    expect(parseTelegramStart(`/start ${payload.toUpperCase()}`)).toBeNull();
    expect(parseTelegramStart("what's BTC doing")).toBeNull();
  });

  it("坏的所有者 id / nonce 不出 payload", () => {
    expect(() => telegramStartPayload("not-a-uuid", NONCE)).toThrow();
    expect(() => telegramStartPayload(OWNER, "short")).toThrow();
  });
});

describe("send_message 入参与账号显示名", () => {
  it("纯文本 1–4096 字符，两端空白去掉，不收收件人", () => {
    expect(SendMessageInputSchema.parse({ text: "  hi  " })).toEqual({ text: "hi" });
    expect(SendMessageInputSchema.safeParse({ text: "" }).success).toBe(false);
    expect(
      SendMessageInputSchema.safeParse({ text: "x".repeat(TELEGRAM_MESSAGE_MAX + 1) }).success,
    ).toBe(false);
    expect(SendMessageInputSchema.safeParse({ text: "hi", chatId: 1 }).success).toBe(false);
  });

  it("有用户名用 @username，没有用名字，都没有用 Telegram", () => {
    expect(telegramAccountLabel({ username: "trader", firstName: "T" })).toBe("@trader");
    expect(telegramAccountLabel({ firstName: "Ann" })).toBe("Ann");
    expect(telegramAccountLabel({})).toBe("Telegram");
  });
});

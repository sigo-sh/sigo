// 绑定回执（SIGLA-2475，ADR-0306 §11）：写明绑到哪个 Sigla 账号、能在这里和 bot 对话，并带三条披露。
import { describe, expect, it } from "vitest";

import { TELEGRAM_DISCLOSURES, telegramLinkReceipt } from "./telegramLinkReceipt";

const ADDRESS = "0x1234567890abcdef1234567890abcdef12345678";

describe("telegramLinkReceipt", () => {
  it("Channel 开通：账号缩写 + 可在这里对话 + 三条披露 + 解绑提示", () => {
    expect(telegramLinkReceipt({ masterAddress: ADDRESS })).toBe(
      [
        "Connected to Sigla account 0x1234…5678. You can now chat with your bots here — each bot has its own topic. Your bots can also message you here when you allow them to.",
        "",
        "Good to know:",
        "• Telegram keeps this chat on its servers. Chats with bots aren't end-to-end encrypted.",
        "• If you disconnect, Sigla can't delete the chat history in Telegram.",
        "• Anyone who gets into your Telegram account can talk to your bots. Turn on two-step verification in Telegram (Settings → Privacy and Security).",
        "",
        "Tap Disconnect to stop.",
      ].join("\n"),
    );
  });

  it("三条披露：非端到端加密 / 解绑删不掉历史 / 建议两步验证", () => {
    expect(TELEGRAM_DISCLOSURES).toHaveLength(3);
    expect(TELEGRAM_DISCLOSURES[0]).toMatch(/end-to-end/);
    expect(TELEGRAM_DISCLOSURES[1]).toMatch(/can't delete/);
    expect(TELEGRAM_DISCLOSURES[2]).toMatch(/two-step verification/);
  });
});

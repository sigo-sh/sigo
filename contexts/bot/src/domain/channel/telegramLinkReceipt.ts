// Telegram 绑定回执（ADR-0306 §11，SIGLA-2475）：绑定落成后发到主聊天。写明绑到哪个 Sigla 账号（主钱包地址缩写，SIGLA-2380）、
// Channel 开通时说明「可以在这里直接和 bot 对话」，并附 §11 必须写的三件事：
// (1) Telegram 在其服务器保存对话、bot 对话非端到端加密；(2) 解绑后 Telegram 里的历史 Sigla 删不掉（bot 只能删 48 小时内自己发的消息，
// https://core.telegram.org/bots/api#deletemessage）；(3) Telegram 账号安全 = 入口安全，建议开两步验证。
// bot Worker 无 i18n，话术英文（同其他 Channel 系统话术）；App 绑定页的同义文案走两壳 i18n。

/** §11 三条披露（回执里逐条加「• 」）。 */
export const TELEGRAM_DISCLOSURES = [
  "Telegram keeps this chat on its servers. Chats with bots aren't end-to-end encrypted.",
  "If you disconnect, Sigla can't delete the chat history in Telegram.",
  "Anyone who gets into your Telegram account can talk to your bots. Turn on two-step verification in Telegram (Settings → Privacy and Security).",
] as const;

/**
 * 绑定回执正文（纯文本，按钮「Disconnect」由调用方挂）。绑定落成即同时开通 Channel 身份（一个所有者每网只绑一个账号，第二个直接拒，
 * ADR-0306 §3），故恒说能在这里对话。
 */
export function telegramLinkReceipt(input: { readonly masterAddress: string | null }): string {
  const { masterAddress } = input;
  const account =
    masterAddress === null
      ? "your Sigla account"
      : `Sigla account ${masterAddress.slice(0, 6)}…${masterAddress.slice(-4)}`;
  const lead = `Connected to ${account}. You can now chat with your bots here — each bot has its own topic. Your bots can also message you here when you allow them to.`;
  return [
    lead,
    "",
    "Good to know:",
    ...TELEGRAM_DISCLOSURES.map((line) => `• ${line}`),
    "",
    "Tap Disconnect to stop.",
  ].join("\n");
}

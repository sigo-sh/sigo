import { z } from "zod";

// `telegram` connector 的 tool 契约与绑定链接（SIGLA-2400，ADR-0291 §3.5 / ADR-0289 §2 `account_link` / ADR-0295 §7）。零运行时依赖。
// v1 只能发给所有者自己与 Sigla 平台 bot 的私聊：收件人恒为连接里绑定的 chat，入参里没有收件人。

export const TELEGRAM_CONNECTOR_ID = "telegram";

export const TELEGRAM_TOOL_NAMES = {
  sendMessage: "telegram__send_message",
} as const;

export const TELEGRAM_WRITE_TOOL_NAMES = [TELEGRAM_TOOL_NAMES.sendMessage] as const;
export type TelegramWriteToolName = (typeof TELEGRAM_WRITE_TOOL_NAMES)[number];

export function isTelegramWriteTool(name: string): name is TelegramWriteToolName {
  return (TELEGRAM_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

/** Telegram `sendMessage` 的正文上限（1–4096 字符，https://core.telegram.org/bots/api#sendmessage）。 */
export const TELEGRAM_MESSAGE_MAX = 4096;

export const SendMessageInputSchema = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(TELEGRAM_MESSAGE_MAX)
    .describe("The message, plain text (no markdown rendering). Links are not previewed."),
});
export type SendMessageInput = z.output<typeof SendMessageInputSchema>;

// ── 绑定链接 `t.me/<bot>?start=<payload>` ────────────────────────────────────────

/**
 * `/start` 的参数：`<所有者 id 去横杠的 32 位 hex><一次性 nonce 32 位 base64url>`，共 64 字符——Telegram deep link 参数上限 64、只许
 * `A-Za-z0-9_-`（https://core.telegram.org/bots/features#deep-linking）。所有者 id 只用来把 webhook 路由到所有者 DO，绑定凭的是 nonce
 *（一次性、10 分钟、DO 里只存哈希）。
 */
const START_PAYLOAD = /^([0-9a-f]{32})([A-Za-z0-9_-]{32})$/;
const OWNER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 绑定 nonce：24 字节随机，base64url 正好 32 字符。 */
export const TELEGRAM_LINK_NONCE_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export function telegramStartPayload(ownerId: string, nonce: string): string {
  if (!OWNER_ID.test(ownerId) || !TELEGRAM_LINK_NONCE_PATTERN.test(nonce)) {
    throw new Error("bad telegram link payload input");
  }
  return `${ownerId.replaceAll("-", "")}${nonce}`;
}

export function telegramLinkUrl(botUsername: string, payload: string): string {
  return `https://t.me/${botUsername}?start=${payload}`;
}

/** 消息正文是不是 `/start <payload>`（Telegram 客户端点 Start 时发的）；不是 → null。 */
export function parseTelegramStart(
  text: string,
): { readonly ownerId: string; readonly nonce: string } | null {
  const match = /^\/start ([A-Za-z0-9_-]{64})$/.exec(text.trim());
  const payload = match?.[1] === undefined ? null : START_PAYLOAD.exec(match[1]);
  if (payload === null || payload[1] === undefined || payload[2] === undefined) return null;
  const hex = payload[1];
  const ownerId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { ownerId, nonce: payload[2] };
}

// ── 绑定回执上的「Disconnect」按钮（SIGLA-2380 review 第 1 条）────────────────────────

/**
 * 按钮的 `callback_data`：`stop:<所有者 id 去横杠>`（37 字节，上限 64，https://core.telegram.org/bots/api#inlinekeyboardbutton）。所有者
 * id 只用来路由到所有者 DO；断开哪个连接凭回调来自哪个私聊（Telegram 服务器给的 chat_id，webhook secret 已核），外人伪造不了。
 */
export function telegramStopCallbackData(ownerId: string): string {
  if (!OWNER_ID.test(ownerId)) throw new Error("bad owner id");
  return `stop:${ownerId.replaceAll("-", "")}`;
}

/** `callback_data` 是不是「Disconnect」；是 → 所有者 id。 */
export function parseTelegramStopCallback(data: string): string | null {
  const match = /^stop:([0-9a-f]{32})$/.exec(data);
  const hex = match?.[1];
  if (hex === undefined) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 连接的外部账号显示名：`@username`，没有用户名用名字（Telegram 用户名可空）。 */
export function telegramAccountLabel(from: {
  readonly username?: string | undefined;
  readonly firstName?: string | undefined;
}): string {
  const username = from.username?.trim() ?? "";
  if (username !== "") return `@${username}`;
  const name = (from.firstName ?? "").trim().slice(0, 64);
  return name === "" ? "Telegram" : name;
}

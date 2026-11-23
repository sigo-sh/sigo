import type { TelegramEntity, TelegramText } from "./telegramRender";

// 主聊天 = bot 目录（ADR-0306 §4，SIGLA-2468）：主聊天只做系统用途，`/help`、不带载荷的 `/start` 与任意自由文本都回 bot 列表，
// 每项是该 bot 私聊 topic 的链接；不猜目标 bot。
// 链接形状照 Bot API 10.4：私聊 topic 链接 `https://t.me/<bot_username>/<message_thread_id>`，只对 topic 所在私聊的那个用户打得开。
// https://core.telegram.org/bots/api-changelog （Bot API 10.4）

const DIRECTORY_HEADER = "Your bots — tap one to open its topic:";
const NO_BOTS =
  "You don't have any bots yet. Create one in the Sigla app and its topic will show up here.";

/** 平台 bot 私聊里某个 topic 的链接。 */
export function telegramTopicLink(botUsername: string, messageThreadId: number): string {
  return `https://t.me/${botUsername}/${String(messageThreadId)}`;
}

/** bot 列表：每个 bot 一行，名字挂 `text_link`；还没有 topic 的只列名字。 */
export function telegramBotDirectory(
  botUsername: string,
  bots: readonly { readonly name: string; readonly messageThreadId: number | null }[],
): TelegramText {
  if (bots.length === 0) return { text: NO_BOTS, entities: [] };
  let text = DIRECTORY_HEADER;
  const entities: TelegramEntity[] = [];
  for (const bot of bots) {
    text += "\n• ";
    if (bot.messageThreadId !== null) {
      // offset / length 按 UTF-16 码元（JS 字符串长度即是）
      entities.push({
        type: "text_link",
        offset: text.length,
        length: bot.name.length,
        url: telegramTopicLink(botUsername, bot.messageThreadId),
      });
    }
    text += bot.name;
  }
  return { text, entities };
}

/**
 * `/help` 或绑定之外的 `/start`（可带 `@<bot>` 后缀，https://core.telegram.org/bots/features#commands）。合法的绑定载荷在 webhook 入口
 * 已先被认走；走到这里的 `/start` 不带载荷或载荷不合法，一律当列表命令，不喂给 bot。
 */
export function isTelegramDirectoryCommand(text: string): boolean {
  return /^\/(?:help(?:@[A-Za-z0-9_]+)?|start(?:@[A-Za-z0-9_]+)?(?:\s[\s\S]*)?)$/.test(text.trim());
}

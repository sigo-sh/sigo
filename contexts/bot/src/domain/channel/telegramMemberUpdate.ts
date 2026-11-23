// Telegram 的 `my_chat_member` update（ADR-0306 §8，SIGLA-2473）：私聊里平台 bot 的成员状态变了。v1 只关心「所有者拉黑了 bot」——
// 私聊里 `new_chat_member.status` 变成 `kicked`。认人照旧只凭 `from.id`（私聊里恒等于 chat id）。纯函数、零运行时依赖。
// https://core.telegram.org/bots/api#chatmemberupdated · https://core.telegram.org/bots/api#chatmemberbanned

import { isPositiveId, plainObjectOf } from "./plainObject";

export interface TelegramBlocked {
  readonly updateId: number;
  /** 拉黑的人（Telegram 数字 user id，十进制串）。 */
  readonly fromId: string;
  /** 私聊 chat id（十进制串，恒等于 `fromId`）。 */
  readonly chatId: string;
}

/** 私聊里本人把平台 bot 拉黑 → `TelegramBlocked`；其余（解除拉黑、群聊、别的 update）→ null。 */
export function parseTelegramBlocked(update: unknown): TelegramBlocked | null {
  const root = plainObjectOf(update);
  const updateId = root?.["update_id"];
  const changed = plainObjectOf(root?.["my_chat_member"]);
  if (!isPositiveId(updateId) || changed === null) return null;
  const chat = plainObjectOf(changed["chat"]);
  const from = plainObjectOf(changed["from"]);
  const status = plainObjectOf(changed["new_chat_member"])?.["status"];
  const chatId = chat?.["id"];
  if (
    chat?.["type"] !== "private" ||
    !isPositiveId(chatId) ||
    from === null ||
    from["is_bot"] === true ||
    from["id"] !== chatId ||
    status !== "kicked"
  ) {
    return null;
  }
  return { updateId, fromId: String(chatId), chatId: String(chatId) };
}

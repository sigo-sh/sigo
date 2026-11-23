// 站内提示的纯判定（ADR-0197 §4）：两次 bot 列表快照之间，哪些 bot 有了「用户还没看」的新产出。
import type { BotView } from "@sigla/bot";

/**
 * 新产出 = 上一份快照里该 bot 存在且最后消息时间更早，这一份 unread 且最后消息更晚。
 * 首份快照（prev 为空）只定基线、不提示；静音的 bot、正看着线程的 bot 不提示。
 */
export function botNewOutputs(
  prev: readonly BotView[] | undefined,
  next: readonly BotView[],
  viewingBotId: string | null,
): readonly BotView[] {
  if (prev === undefined) return [];
  const before = new Map(prev.map((bot) => [bot.botId, bot.lastMessageAt]));
  return next.filter((bot) => {
    if (!bot.unread || bot.notificationsMuted || bot.botId === viewingBotId) return false;
    if (!before.has(bot.botId)) return false;
    const was = before.get(bot.botId) ?? null;
    return bot.lastMessageAt !== null && (was === null || bot.lastMessageAt > was);
  });
}

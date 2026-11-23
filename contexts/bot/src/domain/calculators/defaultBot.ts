// 「发一条消息」默认交给哪个 bot（两壳共用）：首页输入框的默认选中、未登录发送登录后补发的落点（SIGLA-1952 / SIGLA-1953）。
import type { BotView } from "../value-objects/chatProtocol";

/** 最近聊过的那个（`lastMessageAt` 最新）；都没聊过选列表第一个；没有 bot 为 undefined。 */
export function defaultComposerBot(bots: readonly BotView[]): BotView | undefined {
  let latest: BotView | undefined;
  for (const bot of bots) {
    if (bot.lastMessageAt === null) continue;
    if (
      latest === undefined ||
      Date.parse(bot.lastMessageAt) > Date.parse(latest.lastMessageAt ?? "")
    )
      latest = bot;
  }
  return latest ?? bots[0];
}

/**
 * 登录后还没有 bot 时自动建的那个空白 bot 的名字（SIG-22）：品牌名，不随 locale 翻译、不按建号时的界面语言落库——
 * 名字是用户可改的持久数据，会进 system prompt 与 Telegram topic 标题。
 */
export const DEFAULT_BOT_NAME = "Sigla Bot";

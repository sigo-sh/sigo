// 一条 bot 回复 → Telegram 消息（SIGLA-2469，ADR-0306 §9）：正文走受限 markdown 渲染（`renderTelegramMarkdown`，外链白名单 = 本条回答
// tool 结果里的来源），回报卡片 / 图表 / 持仓表等富组件降级成一行文字摘要（各卡片 kind 的持有方在登记里给），末尾挂「在 App 中查看」深链（https universal link，落到该线程
// 的这条消息）。超过单条上限按段落切成多条。纯函数，卡片解码沿用线程读模型（`threadCardsOf`），不另起一套。
import type { UIMessage } from "ai";

import { threadCardsOf, threadCardSummary, type ThreadCardRegistry } from "@sigla/agent-tooling";

import { messageText } from "../calculators/threadModel";
import { allowedLinksOf, webSourcesOf } from "../calculators/webSourceModel";
import {
  concatTelegramText,
  renderTelegramMarkdown,
  splitTelegramText,
  telegramLinkedLines,
  type TelegramText,
} from "./telegramRender";

/** 两网的站点（universal link 的 origin，ADR-0303 §4：每个域名只认一个 App）。 */
const SITE_ORIGINS = {
  mainnet: "https://sigla.pro",
  testnet: "https://testnet.sigla.pro",
} as const;

export function siglaSiteOrigin(network: keyof typeof SITE_ORIGINS): string {
  return SITE_ORIGINS[network];
}

/**
 * 线程消息的 universal link：`<站点>/bot/<bot_id>?m=<message_id>`，web 进该 bot 的线程并定位到那条消息。不带所有者 id：这条链接会留在
 * Telegram 的服务器上，内部 id 不往外写（review S4）；落地页按当前登录的账户处理。
 */
export function botThreadLink(
  origin: string,
  target: { readonly botId: string; readonly messageId: string },
): string {
  const query = new URLSearchParams({ m: target.messageId });
  return `${origin}/bot/${encodeURIComponent(target.botId)}?${query.toString()}`;
}

export const TELEGRAM_OPEN_IN_APP_LABEL = "Open in Sigla";

/** 兜底卡（本版不认识的 kind）的一行摘要。 */
const UNKNOWN_CARD_SUMMARY = "A card from this reply";

/**
 * 这条 bot 回复要发的 Telegram 消息（按顺序发）；正文与卡片都空 → `[]`（调用方给兜底话术）。`threadLink` = 这条消息的 universal link，
 * 只在有富组件时挂（纯文字回复没有 App 里才看得到的东西）。
 */
export function telegramReplyOf<C extends { readonly kind: string }>(
  message: UIMessage,
  options: {
    readonly threadLink: string | null;
    /** 线程卡片登记（组合根拼：核心 + 各能力）：卡片解码与一行摘要都走它，不另起一套。 */
    readonly cards: ThreadCardRegistry<C>;
  },
): TelegramText[] {
  const body = renderTelegramMarkdown(
    messageText(message).trim(),
    allowedLinksOf(webSourcesOf(message)),
  );
  const cards = threadCardsOf(message, options.cards);
  const summary =
    cards.length === 0
      ? { text: "", entities: [] }
      : telegramLinkedLines(
          cards.map((card) => threadCardSummary(card, options.cards.kinds) ?? UNKNOWN_CARD_SUMMARY),
          options.threadLink === null
            ? null
            : { label: TELEGRAM_OPEN_IN_APP_LABEL, url: options.threadLink },
        );
  return splitTelegramText(concatTelegramText(body, summary));
}

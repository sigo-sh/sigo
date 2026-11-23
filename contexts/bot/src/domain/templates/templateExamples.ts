import type { UIMessage } from "ai";

import {
  threadCardsOf,
  type ThreadCardRegistry,
  type UnknownThreadCard,
} from "@sigla/agent-tooling";

import type { TemplateKey } from "../value-objects/enums";
import { MORNING_BRIEF_TEMPLATE, RISK_WATCH_TEMPLATE, TRADE_REVIEW_TEMPLATE } from "./botTemplates";

// 模板示例对话（SIGLA-1952，ADR-0239 §9）：未登录访客预览「启用这个模板会得到什么」。静态常量，不调模型、不连线程，两壳共读。
//
// 形状对齐真线程：routine 输入（= 模板 Routine 的 task）→ bot 回报（正文 + venue tool 的回报卡片）。卡片按 wire 形状书写（`hl.*` 卡的形状归
// trade-execution），展示时包回 tool part 过两壳那张线程卡片登记（`threadCardsOf`），示例卡片与真卡片走同一个解码器、同一套渲染器（SIG-234）。
// 数字是示意值（壳在预览上标「示例」），network 一律 mainnet。
//
// 文案是 en-US 源文兼 i18n msgid（同 `botTemplates`）：routine 输入直接复用模板 task 的 msgid，bot 回报的字面量由壳的
// lingui 宏抄一份、单测钉住逐字一致。

export type TemplateExampleSender = "routine" | "bot";

/** 示例里一次 tool 调用的回报：出卡的 tool 名 + 该 tool 带出的卡片。 */
export interface TemplateExampleToolCall {
  /** HL 读 tool 名（`hl__*`）。 */
  readonly tool: string;
  /** wire 上的卡片（未解码）。 */
  readonly cards: readonly Readonly<Record<string, unknown>>[];
}

export interface TemplateExampleMessage {
  /** 线程内唯一，同时是壳文案表的键。 */
  readonly id: string;
  readonly from: TemplateExampleSender;
  readonly text: string;
  /** 只有 bot 消息带；按调用顺序。 */
  readonly toolCalls: readonly TemplateExampleToolCall[];
}

export interface TemplateExampleThread {
  readonly templateKey: TemplateKey;
  readonly messages: readonly TemplateExampleMessage[];
}

const MORNING_BRIEF_EXAMPLE: TemplateExampleThread = {
  templateKey: "morning_brief",
  messages: [
    {
      id: "morning_brief-1",
      from: "routine",
      text: MORNING_BRIEF_TEMPLATE.routine.task,
      toolCalls: [],
    },
    {
      id: "morning_brief-2",
      from: "bot",
      text: "**Overnight:** BTC held above $104k and ETH led the majors, up 3.4%. Funding stayed mild across the board, so nobody is paying much to stay in.\n\n**Your positions:** your ETH long is 38% from liquidation and your SOL short is 27% away — both comfortable.\n\n**Headlines:** spot ETF inflows picked up again, and Hyperliquid volume hit a new weekly high.",
      toolCalls: [
        {
          tool: "hl__get_markets",
          cards: [
            {
              kind: "hl.markets",
              network: "mainnet",
              marketType: "perp",
              markets: [
                { coin: "BTC", base: null, quote: null, markPx: "104250", change24hPct: "1.2" },
                { coin: "ETH", base: null, quote: null, markPx: "3862.5", change24hPct: "3.4" },
                { coin: "SOL", base: null, quote: null, markPx: "171.32", change24hPct: "-0.8" },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const RISK_WATCH_EXAMPLE: TemplateExampleThread = {
  templateKey: "risk_watch",
  messages: [
    {
      id: "risk_watch-1",
      from: "routine",
      text: RISK_WATCH_TEMPLATE.routine.task,
      toolCalls: [],
    },
    {
      id: "risk_watch-2",
      from: "bot",
      text: "Your margin ratio just crossed **0.8**. The ETH long is doing most of the damage: price slipped 4% in the last hour, and it is now 9% from liquidation.\n\nNo open orders would add to the risk. Adding margin or trimming the ETH long would give you room; I’ll check again in 5 minutes.",
      toolCalls: [
        {
          tool: "hl__get_account",
          cards: [
            {
              kind: "hl.account",
              network: "mainnet",
              equityUsd: "12480.55",
              unrealizedPnlUsd: "-1320.4",
              withdrawableUsd: "410.2",
              positions: [
                {
                  coin: "ETH",
                  side: "long",
                  size: "8.5",
                  unrealizedPnlUsd: "-1405.8",
                  roePct: "-21.4",
                },
                {
                  coin: "SOL",
                  side: "short",
                  size: "40",
                  unrealizedPnlUsd: "85.4",
                  roePct: "6.2",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const TRADE_REVIEW_EXAMPLE: TemplateExampleThread = {
  templateKey: "trade_review",
  messages: [
    {
      id: "trade_review-1",
      from: "routine",
      text: TRADE_REVIEW_TEMPLATE.routine.task,
      toolCalls: [],
    },
    {
      id: "trade_review-2",
      from: "bot",
      text: "A green week: **+$842** net across 23 fills, almost all of it from BTC.\n\n- SOL lost $214 over 9 fills — most were quick re-entries after a stop-out.\n- You paid $96 in funding holding the ETH long through two positive-funding days.\n- Your best trades were the ones you held more than a day.",
      toolCalls: [
        {
          tool: "hl__get_trade_history",
          cards: [
            {
              kind: "hl.fills",
              network: "mainnet",
              days: 7,
              perp: [
                { coin: "BTC", fills: 8, volumeUsd: "182400", netPnlUsd: "1121.6" },
                { coin: "SOL", fills: 9, volumeUsd: "46350", netPnlUsd: "-214.3" },
                { coin: "ETH", fills: 6, volumeUsd: "71200", netPnlUsd: "-65.3" },
              ],
              spot: [],
              perpNetPnlUsd: "842",
            },
          ],
        },
        {
          tool: "hl__get_portfolio_performance",
          cards: [
            {
              kind: "hl.performance",
              network: "mainnet",
              range: "week",
              accountValueUsd: "13322.1",
              pnlUsd: "842",
              pnlChangePct: "6.7",
              maxDrawdownPct: "3.1",
              volumeUsd: "299950",
            },
          ],
        },
      ],
    },
  ],
};

/** 每个模板一段示例线程。 */
export const TEMPLATE_EXAMPLE_THREADS: Readonly<Record<TemplateKey, TemplateExampleThread>> = {
  morning_brief: MORNING_BRIEF_EXAMPLE,
  risk_watch: RISK_WATCH_EXAMPLE,
  trade_review: TRADE_REVIEW_EXAMPLE,
};

/** 一条示例消息带出的全部卡片（按 tool 调用顺序）：包回 tool part 过两壳的线程卡片登记解码。 */
export function templateExampleCards<C extends { readonly kind: string }>(
  message: TemplateExampleMessage,
  registry: ThreadCardRegistry<C>,
): readonly (C | UnknownThreadCard)[] {
  const asThread = {
    id: message.id,
    role: "assistant",
    parts: message.toolCalls.map((call, index) => ({
      type: `tool-${call.tool}`,
      toolCallId: `${message.id}-call-${String(index)}`,
      state: "output-available",
      input: {},
      output: { cards: call.cards },
    })),
  } as UIMessage;
  return threadCardsOf(asThread, registry);
}

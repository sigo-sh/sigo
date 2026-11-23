// 一条 bot 回复 → Telegram 消息（SIGLA-2469，ADR-0306 §9）：正文 entities + 富组件摘要 + 「在 App 中查看」深链。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { THREAD_CARDS } from "../calculators/__fixtures__/threadCardRegistry";
import { botThreadLink, siglaSiteOrigin, telegramReplyOf } from "./telegramReply";

function message(parts: unknown[]): UIMessage {
  return { id: "m-1", role: "assistant", parts } as UIMessage;
}

const ACCOUNT_TOOL = {
  type: "tool-hl__get_account",
  toolCallId: "call-1",
  state: "output-available",
  input: {},
  output: {
    cards: [
      {
        kind: "hl.account",
        network: "testnet",
        equityUsd: "1250.5",
        unrealizedPnlUsd: "-12.3",
        withdrawableUsd: "800",
        positions: [
          { coin: "BTC", side: "long", size: "0.01", unrealizedPnlUsd: "-12.3", roePct: "-4.1" },
        ],
      },
    ],
  },
};

const WEB_TOOL = {
  type: "tool-web_search",
  toolCallId: "call-2",
  state: "output-available",
  input: {},
  output: {
    trust: "untrusted",
    items: [{ url: "https://news.example.com/btc", title: "BTC news", publishedAt: null }],
  },
};

describe("botThreadLink", () => {
  it("站点 + /bot/<bot_id>，m = 消息 id；不带所有者 id（内部 id 不写进 Telegram，review S4）", () => {
    const link = botThreadLink(siglaSiteOrigin("testnet"), {
      botId: "6f0c1a2b-0000-4000-8000-000000000001",
      messageId: "msg_9",
    });
    expect(link).toBe("https://testnet.sigla.pro/bot/6f0c1a2b-0000-4000-8000-000000000001?m=msg_9");
    expect(new URL(link).searchParams.has("u")).toBe(false);
    expect(siglaSiteOrigin("mainnet")).toBe("https://sigla.pro");
  });
});

describe("telegramReplyOf", () => {
  it("纯文字回复：只有正文，不挂深链", () => {
    const [only, ...rest] = telegramReplyOf(message([{ type: "text", text: "**BTC** is flat." }]), {
      cards: THREAD_CARDS,
      threadLink: "https://testnet.sigla.pro/bot/b?m=m-1",
    });
    expect(rest).toEqual([]);
    expect(only).toEqual({
      text: "BTC is flat.",
      entities: [{ type: "bold", offset: 0, length: 3 }],
    });
  });

  it("带卡片：正文后一行摘要 + 「Open in Sigla」文字链接指向线程消息", () => {
    const link = "https://testnet.sigla.pro/bot/b?m=m-1";
    const [reply] = telegramReplyOf(
      message([{ type: "text", text: "Here is your account." }, ACCOUNT_TOOL]),
      { cards: THREAD_CARDS, threadLink: link },
    );
    expect(reply?.text).toBe(
      "Here is your account.\n\nAccount (testnet): equity $1250.5, unrealized PnL $-12.3, 1 position\nOpen in Sigla",
    );
    expect(reply?.entities).toEqual([
      {
        type: "text_link",
        offset: reply!.text.length - "Open in Sigla".length,
        length: 13,
        url: link,
      },
    ]);
  });

  it("设置卡（SIGLA-1934）：摘要只说是哪一项设置，不带路由，靠线程深链进 App", () => {
    const [reply] = telegramReplyOf(
      message([
        { type: "text", text: "Change it here." },
        {
          type: "tool-show_setting",
          toolCallId: "call-3",
          state: "output-available",
          input: { target: "bot.models" },
          output: { cards: [{ kind: "core.settings", target: "bot.models" }] },
        },
      ]),
      { cards: THREAD_CARDS, threadLink: "https://testnet.sigla.pro/bot/b?m=m-1" },
    );
    expect(reply?.text).toBe("Change it here.\n\nOpen settings: Models\nOpen in Sigla");
  });

  it("外链白名单取自本条回答的 web tool 结果：来源 URL 成链接，其余包 code", () => {
    const [reply] = telegramReplyOf(
      message([
        WEB_TOOL,
        { type: "text", text: "See https://news.example.com/btc and https://evil.example/x" },
      ]),
      { cards: THREAD_CARDS, threadLink: null },
    );
    const spans = reply!.entities.map((entity) => [
      entity.type,
      reply!.text.slice(entity.offset, entity.offset + entity.length),
    ]);
    expect(spans).toEqual([
      ["url", "https://news.example.com/btc"],
      ["code", "https://evil.example/x"],
    ]);
  });

  it("没有正文也没有卡片 → 空（调用方兜底）", () => {
    expect(telegramReplyOf(message([]), { cards: THREAD_CARDS, threadLink: null })).toEqual([]);
  });
});

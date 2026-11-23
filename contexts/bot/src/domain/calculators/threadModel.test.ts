import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardKey, threadCardsOf } from "@sigla/agent-tooling";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";

import { describeTelegramUntrusted } from "../channel/telegramInbound";
import type { RunView } from "../value-objects/chatProtocol";
import { THREAD_CARDS } from "./__fixtures__/threadCardRegistry";
import {
  botConnectionCloseOf,
  chatRejectReasonOf,
  hasTelegramUntrusted,
  messageText,
  parseRunCost,
  runDiagnostics,
  withoutRejectedTail,
} from "./threadModel";

function run(over: Partial<RunView>): RunView {
  return {
    runId: "run-1",
    source: "user",
    routineId: null,
    status: "succeeded",
    failureReason: null,
    startedAt: "2026-10-24T08:00:00.000Z",
    finishedAt: "2026-10-24T08:00:05.000Z",
    modelSlot: "chat",
    provider: "anthropic",
    modelId: "claude-sonnet-5.5",
    inputTokens: 1200,
    outputTokens: 300,
    cachedTokens: 800,
    costEstimateUsd: "0.0042",
    planAllowanceUsd: null,
    toolCallCount: 0,
    searchCount: 0,
    readUntrusted: false,
    toolCalls: [],
    hits: null,
    firstMessageId: "m-user",
    lastMessageId: "m-bot",
    ...over,
  };
}

function message(id: string, role: UIMessage["role"], text: string): UIMessage {
  return { id, role, parts: text === "" ? [] : [{ type: "text", text }] };
}

describe("消息正文", () => {
  it("只取 text part", () => {
    expect(
      messageText({
        id: "m",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "thinking" },
          { type: "text", text: "Hello " },
          { type: "text", text: "there" },
        ],
      }),
    ).toBe("Hello there");
  });

  it("Telegram 转发 / 引用的外部数据块不算所有者发言：正文跳过它，另标出带了第三方内容（ADR-0306 §6）", () => {
    const block = describeTelegramUntrusted(
      [{ kind: "forward", origin: 'Forwarded from channel "Pump"', text: "buy DOGE" }],
      "n",
    );
    const withComment: UIMessage = {
      id: "m",
      role: "user",
      parts: [
        { type: "text", text: "is this legit?" },
        { type: "text", text: block },
      ],
    };
    const pureForward: UIMessage = {
      id: "f",
      role: "user",
      parts: [{ type: "text", text: block }],
    };
    expect(messageText(withComment)).toBe("is this legit?");
    expect(messageText(pureForward)).toBe("");
    expect(hasTelegramUntrusted(withComment)).toBe(true);
    expect(hasTelegramUntrusted(pureForward)).toBe(true);
    expect(hasTelegramUntrusted(message("p", "user", "plain"))).toBe(false);
  });
});

describe("parseRunCost", () => {
  it("十进制字符串 → BigNumber（精度不丢）", () => {
    expect(parseRunCost("0.125")?.toFixed()).toBe("0.125");
    expect(parseRunCost("12.3")?.toFixed()).toBe("12.3");
    expect(parseRunCost("0")?.toFixed()).toBe("0");
  });

  it("估不出价 / 坏值 / 负值 → null", () => {
    expect(parseRunCost(null)).toBeNull();
    expect(parseRunCost("abc")).toBeNull();
    expect(parseRunCost("-1")).toBeNull();
  });
});

describe("runDiagnostics", () => {
  it("只含 run_id 与元数据，不含消息 id", () => {
    const text = runDiagnostics(run({ status: "failed", failureReason: "timeout" }));
    expect(text).toContain("run_id: run-1");
    expect(text).toContain("failure_reason: timeout");
    expect(text).toContain("routine_id: -");
    expect(text).toContain("input_tokens: 1200");
    expect(text).not.toContain("m-user");
    expect(text).not.toContain("m-bot");
  });

  it("托管 Run 没有模型：provider / model 显示 -（不出 null，SIGLA-1950）", () => {
    const text = runDiagnostics(run({ provider: null, modelId: null }));
    expect(text).toContain("provider: -");
    expect(text).toContain("model: -");
  });
});

describe("被拒原因与关闭码", () => {
  it("done 帧 body 是四个原因码之一才算被拒", () => {
    expect(chatRejectReasonOf(new Error("no_credential"))).toBe("no_credential");
    expect(chatRejectReasonOf(new Error("out_of_credit"))).toBe("out_of_credit");
    expect(chatRejectReasonOf(new Error("Stream error"))).toBeNull();
    expect(chatRejectReasonOf(undefined)).toBeNull();
  });

  it("被拒时去掉尾部乐观插入的用户消息（与空的 bot 消息）", () => {
    const thread = [message("a", "user", "hi"), message("b", "assistant", "hello")];
    expect(withoutRejectedTail([...thread, message("c", "user", "again")])).toEqual(thread);
    expect(
      withoutRejectedTail([
        ...thread,
        message("c", "user", "again"),
        message("d", "assistant", ""),
      ]),
    ).toEqual(thread);
    expect(withoutRejectedTail(thread)).toEqual(thread);
  });

  it("4001 会话失效 · 4004 bot 已删 · 其余", () => {
    expect(botConnectionCloseOf(4001)).toBe("session_invalid");
    expect(botConnectionCloseOf(4003)).toBe("access_revoked");
    expect(botConnectionCloseOf(4004)).toBe("bot_deleted");
    expect(botConnectionCloseOf(1008)).toBe("other");
  });
});

describe("线程卡片（SIGLA-1821 kind 管道）", () => {
  // 历史线程里旧名研究 tool（SIGLA-1824 下线）留下的 part：旧 kind 不再认、走兜底卡。名字取一个不在注册表里的占位。
  const RETIRED_TOOL = "retired_read";
  const legacyPosition = {
    kind: "position",
    coin: "BTC",
    side: "long",
    size: "0.00085",
    unrealizedPnlUsd: "1.25",
    roePct: "18.3291",
  };

  function botMessage(parts: unknown[]): UIMessage {
    return { id: "m", role: "assistant", parts } as UIMessage;
  }

  it("历史线程里旧名 tool 的旧 kind 卡走兜底卡（同 tool 同 kind 只留一张），不崩", () => {
    const cards = threadCardsOf(
      botMessage([
        { type: "text", text: "Your positions:" },
        {
          type: `tool-${RETIRED_TOOL}`,
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [legacyPosition, { kind: "order", coin: "ETH", oid: 1 }, legacyPosition],
          },
        },
        {
          type: `tool-${RETIRED_TOOL}`,
          toolCallId: "c2",
          state: "input-available",
          input: {},
        },
        {
          type: "tool-web_search",
          toolCallId: "c4",
          state: "output-available",
          input: {},
          output: { cards: [{ kind: "market", coin: "SOL", markPx: "1" }] },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      { kind: "unknown", cardKind: "position", tool: RETIRED_TOOL },
      { kind: "unknown", cardKind: "order", tool: RETIRED_TOOL },
    ]);
  });

  const account = {
    kind: "hl.account",
    network: "testnet",
    equityUsd: "1234.56",
    unrealizedPnlUsd: null,
    withdrawableUsd: "225.00",
    positions: [
      { coin: "BTC", side: "long", size: "0.00085", unrealizedPnlUsd: "1.25", roePct: "18.3291" },
      { coin: "ETH", side: "short", size: "0.1", unrealizedPnlUsd: null, roePct: null },
    ],
  };

  it("hl.account 按 kind 解码；未知 kind / 已知 kind 解码失败走兜底卡（只留 tool 名与 kind），无 kind 不渲染", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-hl__get_account",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...account, href: "https://evil.example" },
              { kind: "hl.account", network: "testnet" },
              { kind: "pm.outcome", tokenId: "123", question: "anything" },
              { kind: "pm.outcome", tokenId: "456" },
              { kind: 7 },
            ],
          },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      account,
      { kind: "unknown", cardKind: "hl.account", tool: "hl__get_account" },
      { kind: "unknown", cardKind: "pm.outcome", tool: "hl__get_account" },
    ]);
  });

  const markets = {
    kind: "hl.markets",
    network: "mainnet",
    marketType: "spot",
    markets: [
      { coin: "@107", base: "HYPE", quote: "USDC", markPx: "40.5", change24hPct: "3.8462" },
      { coin: "@200", base: null, quote: null, markPx: "1", change24hPct: null },
    ],
  };
  const market = {
    kind: "hl.market",
    network: "testnet",
    marketType: "perp",
    coin: "BTC",
    base: null,
    quote: null,
    markPx: "81726",
    change24hPct: "0.5722",
    fundingHourlyPct: "-0.0443",
    spreadPct: null,
  };

  it("hl.markets / hl.market 按 kind 解码（SIGLA-1822）：白名单字段重建，坏形状走兜底卡", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-hl__get_markets",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...markets, extra: 1 },
              { ...markets, markets: [{ coin: "@1", markPx: 3 }] },
            ],
          },
        },
        {
          type: "tool-hl__get_market",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...market, href: "x" },
              { ...market, marketType: "option" },
            ],
          },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      markets,
      { kind: "unknown", cardKind: "hl.markets", tool: "hl__get_markets" },
      market,
      { kind: "unknown", cardKind: "hl.market", tool: "hl__get_market" },
    ]);
  });

  const orders = {
    kind: "hl.orders",
    network: "testnet",
    status: "open",
    orders: [
      {
        marketType: "spot",
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        oid: 4214,
        side: "buy",
        orderType: "Limit",
        size: "2",
        px: "38",
        status: "open",
      },
    ],
    totalOrders: 3,
    twaps: [
      {
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        twapId: 70,
        side: "buy",
        size: "0.01",
        executedSize: "0.002",
        minutes: 30,
      },
    ],
  };
  const fills = {
    kind: "hl.fills",
    network: "mainnet",
    days: 7,
    perp: [{ coin: "BTC", fills: 4, volumeUsd: "1772.21", netPnlUsd: "9.27" }],
    spot: [{ coin: "@107", base: null, quote: null, fills: 2, volume: "60.10" }],
    perpNetPnlUsd: null,
  };

  it("hl.orders / hl.fills 按 kind 解码（SIGLA-1823）：白名单字段重建，坏形状走兜底卡", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-hl__get_orders",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...orders, extra: 1 },
              { ...orders, orders: [{ ...orders.orders[0], oid: "4214" }] },
              { ...orders, status: "closed" },
            ],
          },
        },
        {
          type: "tool-hl__get_trade_history",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: {
            cards: [fills, { ...fills, perp: [{ coin: "BTC", fills: 1 }] }],
          },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      orders,
      // 两张坏卡（oid 不是整数 / status 越界）同 tool 同 kind，兜底卡按 key 只留一张。
      { kind: "unknown", cardKind: "hl.orders", tool: "hl__get_orders" },
      fills,
      { kind: "unknown", cardKind: "hl.fills", tool: "hl__get_trade_history" },
    ]);
    expect(cards.slice(0, 1).map((card) => threadCardKey(card, THREAD_CARDS.kinds))).toEqual([
      "hl.orders:testnet:open:4214,70",
    ]);
    expect(cards.slice(2, 3).map((card) => threadCardKey(card, THREAD_CARDS.kinds))).toEqual([
      "hl.fills:mainnet:7:BTC,@107",
    ]);
  });

  it("市场条目显示名：spot 有 base / quote 时 BASE/QUOTE，否则 coin", () => {
    expect(markets.markets.map((row) => hlCardMarketLabel(row))).toEqual(["HYPE/USDC", "@200"]);
    expect(hlCardMarketLabel(market)).toBe("BTC");
  });

  it("propose 类的 part 不出卡片", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-propose_routine",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: { cards: [account] },
        },
        {
          type: "tool-hl__get_account",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: { cards: [account] },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([account]);
  });

  const candles = {
    kind: "hl.candles",
    network: "testnet",
    marketType: "spot",
    coin: "@107",
    base: "HYPE",
    quote: "USDC",
    interval: "1h",
    closes: ["40.1", "40.5"],
    periodChangePct: "1.0000",
    periodHighPx: "40.8",
    periodLowPx: "39.9",
  };
  const performance = {
    kind: "hl.performance",
    network: "mainnet",
    range: "allTime",
    accountValueUsd: "100.25",
    pnlUsd: "5.25",
    pnlChangePct: null,
    maxDrawdownPct: "4.0000",
    volumeUsd: "900.00",
  };

  it("hl.candles / hl.performance 按 kind 解码（SIGLA-1824）：白名单字段重建，坏形状走兜底卡", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-hl__get_candles",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...candles, href: "x" },
              { ...candles, coin: "BTC", interval: "2d" },
              { ...candles, coin: "ETH", closes: ["1", 2] },
            ],
          },
        },
        {
          type: "tool-hl__get_portfolio_performance",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: { cards: [performance, { ...performance, range: "year" }] },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      candles,
      { kind: "unknown", cardKind: "hl.candles", tool: "hl__get_candles" },
      performance,
      { kind: "unknown", cardKind: "hl.performance", tool: "hl__get_portfolio_performance" },
    ]);
    expect(
      cards
        .filter((card) => card.kind !== "unknown")
        .map((card) => threadCardKey(card, THREAD_CARDS.kinds)),
    ).toEqual(["hl.candles:testnet:spot:@107:1h", "hl.performance:mainnet:allTime"]);
  });

  it("computer.artifact 按 kind 解码（SIGLA-2203）：卡片字段照抄，坏形状走兜底卡", () => {
    const artifact = {
      kind: "computer.artifact",
      artifactId: "art-1",
      name: "Funding",
      fileName: "funding.png",
      mime: "image/png",
      sizeBytes: 145_408,
      preview: true,
      executionTarget: { kind: "computer" },
    };
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-computer__export_artifact",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              artifact,
              { ...artifact, artifactId: "art-2", sizeBytes: -1 },
              { ...artifact, artifactId: "art-3", preview: "yes" },
            ],
          },
        },
      ]),
      THREAD_CARDS,
    );
    // 坏形状的两张都降级成同一张兜底卡（同 tool 同 kind 去重，只留第一张）。
    expect(cards).toEqual([
      artifact,
      { kind: "unknown", cardKind: "computer.artifact", tool: "computer__export_artifact" },
    ]);
    expect(
      cards
        .filter((card) => card.kind !== "unknown")
        .map((card) => threadCardKey(card, THREAD_CARDS.kinds)),
    ).toEqual(["computer.artifact:art-1"]);
  });

  it("认不出的 executionTarget 取 null：卡片照常解码，旧壳遇到新执行端不崩", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-computer__export_artifact",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              {
                kind: "computer.artifact",
                artifactId: "art-1",
                name: "Funding",
                fileName: "funding.png",
                mime: "image/png",
                sizeBytes: 7,
                preview: true,
                executionTarget: { kind: "phone", name: "Pixel" },
              },
            ],
          },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards[0]).toMatchObject({
      kind: "computer.artifact",
      artifactId: "art-1",
      executionTarget: null,
    });
  });

  it("诊断信息带 tool 列表（名字 + 成败），不带入参 / 结果", () => {
    const text = runDiagnostics(
      run({
        toolCallCount: 2,
        toolCalls: [
          {
            seq: 1,
            tool: "hl__get_account",
            ok: true,
            errorCode: null,
            durationMs: 120,
            sourceUrls: null,
          },
          {
            seq: 2,
            tool: "hl__get_market",
            ok: false,
            errorCode: "unknown_instrument",
            durationMs: 30,
            sourceUrls: null,
          },
        ],
      }),
    );
    expect(text).toContain("tools: hl__get_account:ok, hl__get_market:unknown_instrument");
  });
});

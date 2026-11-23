import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { RunView } from "../value-objects/chatProtocol";
import { allowedLinksOf, linkSegments, runSourceDomains, webSourcesOf } from "./webSourceModel";

const WRAPPED = '<<<untrusted_content id="n">>>\nbody\n<<<end_untrusted_content id="n">>>';

function botMessage(parts: unknown[]): UIMessage {
  return { id: "m-bot", role: "assistant", parts } as UIMessage;
}

const SEARCH_PART = {
  type: "tool-web_search",
  toolCallId: "call_1",
  state: "output-available",
  input: { query: "hl", mode: "news" },
  output: {
    trust: "untrusted",
    items: [
      {
        url: "https://www.CoinDesk.com/hl",
        domain: "coindesk.com",
        title: "HL upgrade",
        publishedAt: "2026-10-24T00:00:00.000Z",
        content: WRAPPED,
      },
      {
        url: "javascript:alert(1)",
        domain: "x",
        title: "bad",
        publishedAt: null,
        content: WRAPPED,
      },
      {
        url: "https://theblock.co/a",
        domain: "theblock.co",
        title: "",
        publishedAt: null,
        content: WRAPPED,
      },
    ],
  },
};

describe("webSourcesOf", () => {
  it("只取网页类 tool 的 untrusted 成功输出；非 http(s) 丢掉、域名按 URL 现算、同页去重", () => {
    const sources = webSourcesOf(
      botMessage([
        SEARCH_PART,
        {
          type: "tool-fetch_url",
          toolCallId: "call_2",
          state: "output-available",
          input: { url: "https://www.coindesk.com/hl/" },
          output: {
            trust: "untrusted",
            items: [
              {
                url: "https://www.coindesk.com/hl/",
                domain: "spoof",
                title: "dup",
                publishedAt: null,
                content: WRAPPED,
              },
            ],
          },
        },
        {
          type: "tool-fetch_url",
          toolCallId: "call_3",
          state: "output-available",
          input: {},
          output: { error: "url_not_allowed", message: "…" },
        },
        // HL 研究 tool 的结果不是来源
        {
          type: "tool-hl__get_markets",
          toolCallId: "call_4",
          state: "output-available",
          input: {},
          output: { cards: [] },
        },
      ]),
    );
    expect(sources).toEqual([
      {
        url: "https://www.CoinDesk.com/hl",
        domain: "coindesk.com",
        title: "HL upgrade",
        publishedAt: "2026-10-24T00:00:00.000Z",
      },
      { url: "https://theblock.co/a", domain: "theblock.co", title: null, publishedAt: null },
    ]);
  });
});

describe("外链白名单 linkSegments", () => {
  const allowed = allowedLinksOf(webSourcesOf(botMessage([SEARCH_PART])));

  it("本次 tool 结果里出现过的 URL 成链接（规范形比对），其余纯文本", () => {
    expect(
      linkSegments("Read https://www.coindesk.com/hl/ and https://evil.example/x.", allowed),
    ).toEqual([
      { kind: "text", start: 0, text: "Read " },
      {
        kind: "link",
        start: 5,
        text: "https://www.coindesk.com/hl/",
        url: "https://www.coindesk.com/hl/",
      },
      { kind: "text", start: 33, text: " and https://evil.example/x." },
    ]);
  });

  it("markdown 图片 `![](https://evil/?x)` 原样纯文本：不成链接、也没有图片段", () => {
    const text = "Chart: ![](https://evil/?x) done";
    expect(linkSegments(text, allowed)).toEqual([{ kind: "text", start: 0, text }]);
  });

  it("没有任何来源时整段纯文本", () => {
    expect(linkSegments("https://coindesk.com/hl", new Set())).toEqual([
      { kind: "text", start: 0, text: "https://coindesk.com/hl" },
    ]);
  });
});

describe("runSourceDomains（运行详情的网页来源）", () => {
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
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      costEstimateUsd: null,
      planAllowanceUsd: null,
      toolCallCount: 2,
      searchCount: 1,
      readUntrusted: true,
      hits: null,
      toolCalls: [
        {
          seq: 1,
          tool: "web_search",
          ok: true,
          errorCode: null,
          durationMs: 1,
          sourceUrls: [
            "https://www.coindesk.com/a",
            "https://coindesk.com/b",
            "https://theblock.co/c",
          ],
        },
        {
          seq: 2,
          tool: "save_profile_entry",
          ok: true,
          errorCode: null,
          durationMs: 1,
          sourceUrls: null,
        },
      ],
      firstMessageId: "m-user",
      lastMessageId: "m-bot",
      ...over,
    };
  }

  it("各次 tool 调用读过的来源域名，去重、按调用顺序", () => {
    expect(runSourceDomains(run({}))).toEqual(["coindesk.com", "theblock.co"]);
  });

  it("没有来源 URL → 空", () => {
    expect(runSourceDomains(run({ toolCalls: [] }))).toEqual([]);
  });
});

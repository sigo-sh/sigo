import { describe, expect, it } from "vitest";

import { containsUntrustedContent, estimateTokens } from "@sigla/agent-tooling";

import {
  THREAD_SEARCH_ITEM_MAX_CHARS,
  THREAD_SEARCH_MAX_TOKENS,
} from "../../tools/core/threadSearchTool";
import {
  assembleThreadSearch,
  recallTextMatches,
  type ThreadSearchCandidate,
} from "./threadSearch";

const BOT = { id: "bot-1", name: "Trader" };
const ASOF = new Date("2026-11-07T08:00:00Z");

function candidate(
  over: Partial<ThreadSearchCandidate> & { messageId: string },
): ThreadSearchCandidate {
  return {
    runId: `run-${over.messageId}`,
    recordedAt: "2026-08-01T00:00:00.000Z",
    role: "user",
    sourceBot: BOT,
    runSource: "user",
    text: "开空 ETH，理由是资金费率转正",
    runTainted: false,
    runCustomEndpoint: false,
    ...over,
  };
}

const options = {
  asOf: ASOF,
  limit: 5,
  includeUntrusted: false,
  nonce: () => "n1",
  complete: true,
};

describe("recallTextMatches（逐字索引的假阳性过滤）", () => {
  it("跨标点的逐字命中被滤掉，紧挨着的照留", () => {
    expect(recallTextMatches("我开了空。单子还在", ["空单"])).toBe(false);
    expect(recallTextMatches("这笔空单先拿着", ["空单"])).toBe(true);
  });

  it("NFKC、大小写与拉丁分隔符不论；任一关键词命中即可", () => {
    expect(recallTextMatches("杠杆不超过５Ｘ", ["5x"])).toBe(true);
    expect(recallTextMatches("watch ETH/USD", ["eth-usd"])).toBe(true);
    expect(recallTextMatches("止损 2900", ["强平", "止损"])).toBe(true);
    expect(recallTextMatches("止损 2900", ["强平"])).toBe(false);
    expect(recallTextMatches("任意", undefined)).toBe(true);
  });
});

describe("assembleThreadSearch", () => {
  it("同一 Run 至多 2 条；外壳带 asOf 与旧数字提示", () => {
    const run = "run-shared";
    const { output } = assembleThreadSearch(
      [
        candidate({ messageId: "a", runId: run }),
        candidate({ messageId: "b", runId: run, role: "assistant" }),
        candidate({ messageId: "c", runId: run, role: "assistant" }),
        candidate({ messageId: "d" }),
      ],
      options,
    );
    expect(output.hits.map((hit) => hit.messageId)).toEqual(["a", "b", "d"]);
    expect(output.asOf).toBe(ASOF.toISOString());
    expect(output.notice).toContain("give its date");
    expect(output.withheld).toEqual([]);
  });

  it("污染 Run 的助手文本默认只进 withheld（同 Run 列一次），用户原话照给", () => {
    const { output, tainted } = assembleThreadSearch(
      [
        candidate({ messageId: "u", runId: "run-t", runTainted: true }),
        candidate({ messageId: "a1", runId: "run-t", role: "assistant", runTainted: true }),
        candidate({ messageId: "a2", runId: "run-x", role: "assistant", runTainted: true }),
      ],
      options,
    );
    expect(tainted).toBe(false);
    expect(output.hits.map((hit) => hit.messageId)).toEqual(["u"]);
    expect(output.withheld).toEqual([
      { runId: "run-t", recordedAt: "2026-08-01T00:00:00.000Z", sourceBot: BOT },
      { runId: "run-x", recordedAt: "2026-08-01T00:00:00.000Z", sourceBot: BOT },
    ]);
    expect(containsUntrustedContent(output)).toBe(false);
    expect(output.notice).toContain("includeUntrusted");
  });

  it("includeUntrusted：污染 Run 的文本用 nonce 包装返回，并要求本 Run 打污染", () => {
    const { output, tainted } = assembleThreadSearch(
      [candidate({ messageId: "a", role: "assistant", runTainted: true, text: "网页说要加仓" })],
      { ...options, includeUntrusted: true },
    );
    expect(tainted).toBe(true);
    expect(output.hits[0]?.text).toContain('<<<untrusted_content id="n1">>>');
    expect(containsUntrustedContent(output)).toBe(true);
  });

  it("端点上下文的回复（本 Run 已切离端点）同样隔离；取回时只要求记端点来源位，不打污染（ADR-0242 §14）", () => {
    const endpoint = candidate({ messageId: "e", role: "assistant", runCustomEndpoint: true });
    expect(assembleThreadSearch([endpoint], options).output.withheld).toHaveLength(1);
    const included = assembleThreadSearch([endpoint], { ...options, includeUntrusted: true });
    expect(included).toMatchObject({ tainted: false, customContext: true });
    expect(included.output.hits[0]?.text).toContain('<<<untrusted_content id="n1">>>');
  });

  it("单条超 800 字截断并标注；单次超 4K token 丢掉后面的并标 truncated", () => {
    const long = "理".repeat(THREAD_SEARCH_ITEM_MAX_CHARS + 50);
    const { output } = assembleThreadSearch(
      Array.from({ length: 10 }, (_, i) => candidate({ messageId: `m${String(i)}`, text: long })),
      { ...options, limit: 10 },
    );
    expect(output.hits[0]?.truncated).toBe(true);
    expect(Array.from(output.hits[0]?.text ?? "")).toHaveLength(THREAD_SEARCH_ITEM_MAX_CHARS);
    expect(output.truncated).toBe(true);
    expect(output.hits.length).toBeLessThan(10);
    expect(estimateTokens(JSON.stringify(output))).toBeLessThanOrEqual(THREAD_SEARCH_MAX_TOKENS);
    expect(output.notice).toContain("narrow the search");
  });

  it("没命中明说「没搜到不等于没聊过」；索引没对账完也明说", () => {
    const { output } = assembleThreadSearch([], { ...options, complete: false });
    expect(output.hits).toEqual([]);
    expect(output.notice).toContain("does not mean it was never discussed");
    expect(output.notice).toContain("still catching up");
  });

  it("展开前后文不按 Run 限条", () => {
    const { output } = assembleThreadSearch(
      ["a", "b", "c"].map((id) => candidate({ messageId: id, runId: "run-1" })),
      { ...options, around: true },
    );
    expect(output.hits).toHaveLength(3);
  });
});

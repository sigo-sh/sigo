import { describe, expect, it } from "vitest";

import {
  containsUntrustedContent,
  estimateThreadTokens,
  estimateTokens,
  wrapUntrustedContent,
} from "@sigla/agent-tooling";

import {
  CONTEXT_BASELINE_TOKENS,
  effectiveContextTokens,
  TOOL_OUTPUT_TOKEN_LIMIT,
  truncateToolOutput,
} from "./contextBudget";

describe("estimateTokens（SIGLA-1968 三类系数：CJK 0.58 / 字母 0.15 / 其余 0.6，向上取整）", () => {
  it("空串 0；纯中文、纯字母、数字各按系数", () => {
    expect(estimateTokens("")).toBe(0);
    // 2 × 0.58 = 1.16 → 2
    expect(estimateTokens("你好")).toBe(2);
    // 3 × 0.15 = 0.45 → 1
    expect(estimateTokens("abc")).toBe(1);
    // 3 × 0.6 = 1.8 → 2
    expect(estimateTokens("123")).toBe(2);
  });

  it("中英数混排：BTC 涨了 5% = 3 字母 + 2 汉字 + 4 其余 = 0.45 + 1.16 + 2.4 = 4.01 → 5", () => {
    expect(estimateTokens("BTC 涨了 5%")).toBe(5);
  });

  it("全角标点按 CJK 算（0.58），不按其余（0.6）", () => {
    // 100 个全角逗号：58；按其余算会是 60
    expect(estimateTokens("，".repeat(100))).toBe(58);
  });

  it("按码点计：emoji 等代理对算一个字符", () => {
    // 1 × 0.6 → 1（按 UTF-16 长度会是 2 × 0.6 → 2）
    expect(estimateTokens("🚀")).toBe(1);
  });
});

describe("estimateThreadTokens：模型看得到的部分（文字 / reasoning / tool 入参与输出）", () => {
  it("文字 + tool 入参 JSON + 字符串输出，合计后取整一次", () => {
    const messages = [
      { parts: [{ type: "text", text: "你好" }] },
      { parts: [{ type: "tool-hl__get_mids", input: { a: 1 }, output: "ok" }] },
    ];
    // 你好 1.16；{"a":1} = 1 字母 + 6 其余 = 3.75；ok = 0.3 → 5.21 → 6
    expect(estimateThreadTokens(messages)).toBe(6);
  });

  it("reasoning 算进去；step-start / 附件元数据这类模型看不到的 part 不算", () => {
    const messages = [
      {
        parts: [
          { type: "step-start" },
          { type: "reasoning", text: "想想" },
          { type: "data-attachment", data: { coin: "BTC" } },
        ],
      },
    ];
    expect(estimateThreadTokens(messages)).toBe(2);
  });

  it("tool 失败的 errorText 也进上下文", () => {
    const messages = [{ parts: [{ type: "dynamic-tool", input: {}, errorText: "boom" }] }];
    // {} 1.2 + boom 0.6 = 1.8 → 2
    expect(estimateThreadTokens(messages)).toBe(2);
  });
});

describe("effectiveContextTokens：anchor + 差值（SIGLA-1968 边界）", () => {
  const anchor = {
    promptTokens: 40_000,
    estimateTokens: 30_000,
    provider: "deepseek",
    modelId: "deepseek-v4-pro",
  } as const;

  it("首个 Run（没有 anchor）：基线常数 + 全量估算", () => {
    expect(CONTEXT_BASELINE_TOKENS).toBe(17_000);
    expect(effectiveContextTokens({ anchor: null, estimateNow: 5_000, provider: "deepseek" })).toBe(
      22_000,
    );
  });

  it("同 provider：回报值 + (当前估算 − 打 anchor 时的估算)，换模型（pro → flash）照样沿用", () => {
    expect(effectiveContextTokens({ anchor, estimateNow: 32_500, provider: "deepseek" })).toBe(
      42_500,
    );
  });

  it("跨 provider：丢弃 anchor，按冷启动算", () => {
    expect(effectiveContextTokens({ anchor, estimateNow: 32_500, provider: "openrouter" })).toBe(
      49_500,
    );
  });

  it("压缩之后差值为负：有效上下文跟着降，不回旧回报值", () => {
    expect(effectiveContextTokens({ anchor, estimateNow: 10_000, provider: "deepseek" })).toBe(
      20_000,
    );
  });

  it("差值再负也不低于 0", () => {
    expect(effectiveContextTokens({ anchor, estimateNow: 0, provider: "deepseek" })).toBe(10_000);
    expect(
      effectiveContextTokens({
        anchor: { ...anchor, promptTokens: 100 },
        estimateNow: 0,
        provider: "deepseek",
      }),
    ).toBe(0);
  });
});

describe("truncateToolOutput：单 tool 输出 8K", () => {
  it("没超：原样返回同一个值", () => {
    const output = { mids: { BTC: "81726" } };
    expect(truncateToolOutput(output)).toBe(output);
  });

  it("超了：只留前缀，明说已截断、请缩小查询，整体不超过 8K", () => {
    expect(TOOL_OUTPUT_TOKEN_LIMIT).toBe(8_000);
    const text = "价".repeat(20_000);
    const result = truncateToolOutput(text) as {
      truncated: boolean;
      message: string;
      partialOutput: string;
    };
    expect(result.truncated).toBe(true);
    expect(result.message).toMatch(/truncated/i);
    expect(result.message).toMatch(/narrow/i);
    expect(text.startsWith(result.partialOutput)).toBe(true);
    // 8000 / 0.58 ≈ 13,793 个汉字封顶；扣掉说明文字后仍应留下绝大部分
    expect(result.partialOutput.length).toBeLessThanOrEqual(13_793);
    expect(result.partialOutput.length).toBeGreaterThan(13_000);
    expect(estimateTokens(JSON.stringify(result))).toBeLessThanOrEqual(8_000);
  });

  it("结构化输出按 JSON 截：转义后的长度也算进 8K", () => {
    const output = { rows: Array.from({ length: 4_000 }, (_, i) => ({ px: `"${String(i)}"` })) };
    const result = truncateToolOutput(output) as { partialOutput: string };
    expect(JSON.stringify(output).startsWith(result.partialOutput)).toBe(true);
    expect(estimateTokens(JSON.stringify(result))).toBeLessThanOrEqual(8_000);
  });

  it("untrusted 包装的开标记在前缀里：截断后仍判得出污染", () => {
    const page = { items: [{ content: wrapUntrustedContent("新闻".repeat(9_000), "n1", 20_000) }] };
    const result = truncateToolOutput(page);
    expect(result).not.toBe(page);
    expect(containsUntrustedContent(result)).toBe(true);
  });
});

import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from "@ai-sdk/provider";
import { simulateReadableStream, streamText, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import type { ModelProvider } from "@sigla/agent-tooling";

import { ModelCallError } from "./modelCallError";
import { runUsageMiddleware, type RunUsageDelta } from "./runUsageMiddleware";

function usage(input: number, cached: number, output: number): LanguageModelV4Usage {
  return {
    inputTokens: { total: input, noCache: input - cached, cacheRead: cached, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

function streamingModel(parts: LanguageModelV4StreamPart[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: parts }) }),
  });
}

function textParts(extra: Partial<Extract<LanguageModelV4StreamPart, { type: "finish" }>> = {}) {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "hi" },
    { type: "text-end", id: "t" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: "stop" },
      usage: usage(1200, 1000, 50),
      ...extra,
    },
  ] as LanguageModelV4StreamPart[];
}

async function run(
  provider: ModelProvider,
  modelId: string,
  parts: LanguageModelV4StreamPart[],
  hosted = false,
) {
  const deltas: RunUsageDelta[] = [];
  const classified: unknown[] = [];
  const errors: unknown[] = [];
  const result = streamText({
    model: wrapLanguageModel({
      model: streamingModel(parts),
      middleware: runUsageMiddleware({
        source: { provider, modelId, hosted, firstContentTimeoutMs: null },
        onUsage: (delta) => deltas.push(delta),
        classifyError: (error) => {
          classified.push(error);
          return "invalid_key";
        },
      }),
    }),
    prompt: "hello",
    onError: ({ error }) => {
      errors.push(error);
    },
  });
  await result.consumeStream();
  return { deltas, classified, errors };
}

describe("runUsageMiddleware", () => {
  it("finish 时按静态价格表估花费，输入 token 含缓存命中", async () => {
    const { deltas } = await run("anthropic", "claude-sonnet-5-5", textParts());
    // 200 × 2 + 1000 × 0.1 + 50 × 10 = 1000 → / 1e6
    expect(deltas).toEqual([
      {
        inputTokens: 1200,
        outputTokens: 50,
        cachedTokens: 1000,
        costEstimateUsd: "0.001",
        planAllowanceUsd: null,
      },
    ]);
  });

  it("OpenRouter 响应带 cost：以响应为准", async () => {
    const { deltas } = await run(
      "openrouter",
      "anthropic/claude-sonnet-5.5",
      textParts({ providerMetadata: { openrouter: { usage: { cost: 0.00042 } } } }),
    );
    expect(deltas[0]?.costEstimateUsd).toBe("0.00042");
  });

  it("不在价格表里（白名单已下线的存量模型）也没有响应 cost：花费记 null，token 照记", async () => {
    const { deltas } = await run("openrouter", "vendor/delisted-model", textParts());
    expect(deltas).toEqual([
      {
        inputTokens: 1200,
        outputTokens: 50,
        cachedTokens: 1000,
        costEstimateUsd: null,
        planAllowanceUsd: null,
      },
    ]);
  });

  it("OpenCode Go：占套餐额度取逐步 usage.raw.opencode.allowance，花费记 null（套餐模型没有静态价，ADR-0287 §8）", async () => {
    const raw = { opencode: { billing_source: "go", list_cost: 0.0015582, allowance: 0.0062328 } };
    const { deltas } = await run(
      "opencode_go",
      "deepseek-v4-pro",
      textParts({ usage: { ...usage(1200, 1000, 50), raw } }),
    );
    expect(deltas).toEqual([
      {
        inputTokens: 1200,
        outputTokens: 50,
        cachedTokens: 1000,
        costEstimateUsd: null,
        planAllowanceUsd: "0.0062328",
      },
    ]);
  });

  it("托管调用按影子价估花费（ADR-0312 §3）：Go 的 deepseek-v4.1-flash 按 DeepSeek flash 价、不记占套餐额度（托管不在用户套餐上）；同一模型 BYOK 仍记 null 花费 + 占套餐额度", async () => {
    const raw = { opencode: { billing_source: "go", allowance: 0.001 } };
    const parts = textParts({ usage: { ...usage(1200, 1000, 50), raw } });
    // 200 × 0.3 + 1000 × 0.006 + 50 × 1.2 = 126 → / 1e6
    const hosted = await run("opencode_go", "deepseek-v4.1-flash", parts, true);
    expect(hosted.deltas[0]).toMatchObject({ costEstimateUsd: "0.000126", planAllowanceUsd: null });
    const byok = await run("opencode_go", "deepseek-v4.1-flash", parts);
    expect(byok.deltas[0]).toMatchObject({ costEstimateUsd: null, planAllowanceUsd: "0.001" });
  });

  it("OpenCode Go 的响应缺 allowance 或不是有限非负数：记 null，不记 0（0 会被当成「没占额度」）", async () => {
    for (const raw of [
      {},
      { opencode: {} },
      { opencode: { allowance: "x" } },
      { opencode: { allowance: -1 } },
    ]) {
      const { deltas } = await run(
        "opencode_go",
        "glm-5.3",
        textParts({ usage: { ...usage(10, 0, 5), raw } }),
      );
      expect(deltas[0]?.planAllowanceUsd, JSON.stringify(raw)).toBeNull();
    }
  });

  it("按量付费服务商即使 raw 里带同名字段也不记套餐额度", async () => {
    const { deltas } = await run(
      "deepseek",
      "deepseek-flash",
      textParts({ usage: { ...usage(10, 0, 5), raw: { opencode: { allowance: 1 } } } }),
    );
    expect(deltas[0]?.planAllowanceUsd).toBeNull();
  });

  it("流中途的 error part 归一成 ModelCallError：message 只是错误码，原始错误挂 cause", async () => {
    const raw = new Error("Incorrect API key provided: sk-proj-…wxyz");
    const { classified, errors } = await run("openai", "gpt-6.1-sol", [
      { type: "stream-start", warnings: [] },
      { type: "error", error: raw },
    ]);
    expect(classified).toEqual([raw]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ModelCallError);
    expect((errors[0] as ModelCallError).message).toBe("invalid_key");
    expect((errors[0] as ModelCallError).cause).toBe(raw);
  });

  it("建流就失败：同样归一后抛出", async () => {
    const raw = new Error("boom");
    const model = wrapLanguageModel({
      model: new MockLanguageModelV4({
        doStream: async () => {
          throw raw;
        },
      }),
      middleware: runUsageMiddleware({
        source: {
          provider: "deepseek",
          modelId: "deepseek-flash",
          hosted: false,
          firstContentTimeoutMs: null,
        },
        onUsage: () => undefined,
        classifyError: () => "upstream_error",
      }),
    });
    const errors: unknown[] = [];
    await streamText({
      model,
      prompt: "x",
      maxRetries: 0,
      onError: ({ error }) => {
        errors.push(error);
      },
    }).consumeStream();
    expect((errors[0] as ModelCallError).code).toBe("upstream_error");
  });
});

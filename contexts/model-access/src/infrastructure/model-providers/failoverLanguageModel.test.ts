import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { generateText, simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import type { ModelErrorCode } from "@sigla/agent-tooling";

import { failoverLanguageModel } from "./failoverLanguageModel";
import { ModelCallError } from "./modelCallError";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function textParts(text: string): LanguageModelV4StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE },
  ];
}

type Behaviour =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "throw"; readonly code: ModelErrorCode }
  | { readonly kind: "error-part"; readonly code: ModelErrorCode; readonly afterText?: string };

/** 一个候选：按行为回流 / 抛错，并记下被调了几次。 */
function candidate(behaviour: Behaviour) {
  const calls = { stream: 0, generate: 0, served: 0 };
  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls.stream += 1;
      if (behaviour.kind === "throw") throw new ModelCallError(behaviour.code);
      if (behaviour.kind === "ok")
        return { stream: simulateReadableStream({ chunks: textParts(behaviour.text) }) };
      const head: LanguageModelV4StreamPart[] =
        behaviour.afterText === undefined
          ? [{ type: "stream-start", warnings: [] }]
          : textParts(behaviour.afterText).slice(0, 3);
      return {
        stream: simulateReadableStream({
          chunks: [...head, { type: "error", error: new ModelCallError(behaviour.code) }],
        }),
      };
    },
    doGenerate: async () => {
      calls.generate += 1;
      if (behaviour.kind !== "ok") throw new ModelCallError(behaviour.code);
      return {
        content: [{ type: "text", text: behaviour.text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: USAGE,
        warnings: [],
      };
    },
  });
  return { model: model as LanguageModelV4, calls, onServe: () => (calls.served += 1) };
}

async function stream(model: LanguageModelV4) {
  const errors: unknown[] = [];
  const result = streamText({
    model,
    prompt: "hello",
    maxRetries: 0,
    onError: ({ error }) => {
      errors.push(error);
    },
  });
  return { text: await Promise.resolve(result.text).catch(() => ""), errors };
}

describe("failoverLanguageModel（同一次调用内按序换候选）", () => {
  it("首选建流就抛 upstream_error → 备选接下，只有备选记 served", async () => {
    const a = candidate({ kind: "throw", code: "upstream_error" });
    const b = candidate({ kind: "ok", text: "from b" });
    const { text, errors } = await stream(failoverLanguageModel([a, b]));
    expect(text).toBe("from b");
    expect(errors).toEqual([]);
    expect([a.calls.served, b.calls.served]).toEqual([0, 1]);
  });

  it.each(["model_unavailable", "rate_limited", "plan_limit_reached", "invalid_key"] as const)(
    "流在吐出内容前报 %s → 换备选",
    async (code) => {
      const a = candidate({ kind: "error-part", code });
      const b = candidate({ kind: "ok", text: "from b" });
      expect((await stream(failoverLanguageModel([a, b]))).text).toBe("from b");
      expect(b.calls.served).toBe(1);
    },
  );

  it("已经吐出内容后再报错 → 不换（半截回答不拼续写），错误照常上抛", async () => {
    const a = candidate({ kind: "error-part", code: "upstream_error", afterText: "half" });
    const b = candidate({ kind: "ok", text: "from b" });
    const { errors } = await stream(failoverLanguageModel([a, b]));
    expect(b.calls.stream).toBe(0);
    expect(errors).toHaveLength(1);
    expect(a.calls.served).toBe(1);
  });

  it.each(["plan_limit_reached", "invalid_key"] as const)(
    "首选建流就抛 %s（托管 Go 额度用完 / key 失效，SIG-39）→ 换备选，切换事件带原码",
    async (code) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const a = candidate({ kind: "throw", code });
        const b = candidate({ kind: "ok", text: "from b" });
        expect((await stream(failoverLanguageModel([a, b]))).text).toBe("from b");
        expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([
          { event: "hosted_model_failover", fromCandidate: 0, code },
        ]);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it.each(["plan_limit_reached", "invalid_key"] as const)(
    "候选共用同一把 key（sameCredential，BYOK 摘要回退）：%s 不切，同一把 key 不再打第二次",
    async (code) => {
      const a = candidate({ kind: "throw", code });
      const b = candidate({ kind: "ok", text: "from b" });
      const { errors } = await stream(failoverLanguageModel([a, b], { sameCredential: true }));
      expect(b.calls.stream).toBe(0);
      expect((errors[0] as ModelCallError).code).toBe(code);
    },
  );

  it("候选共用同一把 key 时照样对模型不可用切换", async () => {
    const a = candidate({ kind: "throw", code: "model_unavailable" });
    const b = candidate({ kind: "ok", text: "from b" });
    const model = failoverLanguageModel([a, b], { sameCredential: true });
    expect((await stream(model)).text).toBe("from b");
  });

  it("不可切换的错误（context_overflow）→ 不碰备选", async () => {
    const a = candidate({ kind: "throw", code: "context_overflow" });
    const b = candidate({ kind: "ok", text: "from b" });
    const { errors } = await stream(failoverLanguageModel([a, b]));
    expect(b.calls.stream).toBe(0);
    expect(errors).toHaveLength(1);
  });

  it("候选全挂 → 最后一个候选的错误上抛", async () => {
    const a = candidate({ kind: "throw", code: "upstream_error" });
    const b = candidate({ kind: "throw", code: "rate_limited" });
    const { errors } = await stream(failoverLanguageModel([a, b]));
    expect((errors[0] as ModelCallError).code).toBe("rate_limited");
    expect([a.calls.served, b.calls.served]).toEqual([0, 0]);
  });

  it("非流式同理", async () => {
    const a = candidate({ kind: "throw", code: "upstream_error" });
    const b = candidate({ kind: "ok", text: "from b" });
    const result = await generateText({
      model: failoverLanguageModel([a, b]),
      prompt: "hi",
      maxRetries: 0,
    });
    expect(result.text).toBe("from b");
    expect(b.calls.served).toBe(1);
  });

  it("单候选原样转发，成功时记 served", async () => {
    const a = candidate({ kind: "ok", text: "only" });
    expect((await stream(failoverLanguageModel([a]))).text).toBe("only");
    expect(a.calls.served).toBe(1);
  });
});

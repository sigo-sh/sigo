import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { failoverLanguageModel } from "./failoverLanguageModel";
import { ModelCallError } from "./modelCallError";
import { meteredLanguageModel } from "./runUsageMiddleware";
import { idleTimeoutLanguageModel, MODEL_STREAM_IDLE_TIMEOUT_MS } from "./streamIdleTimeout";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const FINISH: LanguageModelV4StreamPart = {
  type: "finish",
  finishReason: { unified: "stop", raw: "stop" },
  usage: USAGE,
};

/** 按脚本吐帧：数字 = 先等这么多毫秒，`"hang"` = 之后永不再吐也不结束。 */
type Step = LanguageModelV4StreamPart | number | "hang";

function scripted(steps: readonly Step[]) {
  const seen = { signal: undefined as AbortSignal | undefined };
  const model = new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      seen.signal = abortSignal;
      let index = 0;
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          async pull(controller) {
            for (;;) {
              const step = steps[index];
              index += 1;
              if (step === undefined) return controller.close();
              if (step === "hang") return new Promise<void>(() => undefined);
              if (typeof step === "number") {
                await new Promise((resolve) => setTimeout(resolve, step));
                continue;
              }
              return controller.enqueue(step);
            }
          },
        }),
      };
    },
  });
  return { model: model as LanguageModelV4, seen };
}

function text(id: string, delta: string): LanguageModelV4StreamPart[] {
  return [
    { type: "text-start", id },
    { type: "text-delta", id, delta },
    { type: "text-end", id },
  ];
}

const metered = (model: LanguageModelV4, firstContentTimeoutMs: number | null = null) =>
  meteredLanguageModel(model, {
    source: {
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
      hosted: true,
      firstContentTimeoutMs,
    },
    onUsage: () => undefined,
    classifyError: () => "upstream_error",
  });

/** 读完一条流（跑完所有到期计时器），收下全部帧。 */
async function drain(stream: ReadableStream<LanguageModelV4StreamPart>) {
  const parts: LanguageModelV4StreamPart[] = [];
  const reader = stream.getReader();
  const done = (async () => {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      parts.push(next.value);
    }
  })();
  await vi.advanceTimersByTimeAsync(10 * MODEL_STREAM_IDLE_TIMEOUT_MS);
  await done;
  return parts;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("idleTimeoutLanguageModel（SIGLA-2086 流空闲超时）", () => {
  it("建流后只有 stream-start 就挂住 → 到阈值补一帧 ModelCallError(upstream_error) 收尾，并掐断上游连接", async () => {
    const { model, seen } = scripted([{ type: "stream-start", warnings: [] }, "hang"]);
    const { stream } = await idleTimeoutLanguageModel(model).doStream({ prompt: [] });
    const parts = await drain(stream);
    expect(parts.map((part) => part.type)).toEqual(["stream-start", "error"]);
    const error = (parts[1] as { error: unknown }).error;
    expect(error).toBeInstanceOf(ModelCallError);
    expect((error as ModelCallError).code).toBe("upstream_error");
    expect(seen.signal?.aborted).toBe(true);
  });

  it("相邻两帧之间超过阈值（已吐出半句后挂住）同样超时", async () => {
    const { model } = scripted([...text("t", "Hel"), MODEL_STREAM_IDLE_TIMEOUT_MS + 1, FINISH]);
    const { stream } = await idleTimeoutLanguageModel(model).doStream({ prompt: [] });
    const parts = await drain(stream);
    expect(parts.map((part) => part.type)).toEqual([
      "text-start",
      "text-delta",
      "text-end",
      "error",
    ]);
  });

  it("帧持续在来（推理模型长思考：reasoning 帧间隔都在阈值内）→ 总时长超过阈值也不超时", async () => {
    const gap = MODEL_STREAM_IDLE_TIMEOUT_MS - 1;
    const { model } = scripted([
      gap,
      { type: "reasoning-start", id: "r" },
      gap,
      { type: "reasoning-delta", id: "r", delta: "thinking" },
      gap,
      { type: "reasoning-end", id: "r" },
      gap,
      ...text("t", "answer"),
      FINISH,
    ]);
    const { stream } = await idleTimeoutLanguageModel(model).doStream({ prompt: [] });
    const parts = await drain(stream);
    expect(parts.some((part) => part.type === "error")).toBe(false);
    expect(parts.at(-1)?.type).toBe("finish");
  });

  it("建流本身挂住（迟迟不回响应头）→ 到阈值抛 ModelCallError(upstream_error)", async () => {
    let signal: AbortSignal | undefined;
    const model = new MockLanguageModelV4({
      doStream: ({ abortSignal }) => {
        signal = abortSignal;
        return new Promise(() => undefined);
      },
    });
    const call = idleTimeoutLanguageModel(model).doStream({ prompt: [] });
    const settled = call.then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS);
    const error = await settled;
    expect(error).toBeInstanceOf(ModelCallError);
    expect((error as ModelCallError).code).toBe("upstream_error");
    expect(signal?.aborted).toBe(true);
  });

  it("经用量中间件（meteredLanguageModel）：超时帧以 ModelCallError 进 streamText 的 onError", async () => {
    const { model } = scripted([{ type: "stream-start", warnings: [] }, "hang"]);
    const errors: unknown[] = [];
    const result = streamText({
      model: metered(model),
      prompt: "hello",
      maxRetries: 0,
      onError: ({ error }) => {
        errors.push(error);
      },
    });
    const textDone = Promise.resolve(result.text).catch(() => "");
    await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS);
    expect(await textDone).toBe("");
    expect(errors).toHaveLength(1);
    expect((errors[0] as ModelCallError).code).toBe("upstream_error");
  });

  it("托管双候选：首选吐内容前挂住超时 → 切到次选作答，只有次选记 served，切换事件带 upstream_error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hanging = scripted([{ type: "stream-start", warnings: [] }, "hang"]);
    const healthy = scripted([
      { type: "stream-start", warnings: [] },
      ...text("t", "from b"),
      FINISH,
    ]);
    const served = { a: 0, b: 0 };
    const errors: unknown[] = [];
    const result = streamText({
      model: failoverLanguageModel([
        { model: metered(hanging.model), onServe: () => (served.a += 1) },
        { model: metered(healthy.model), onServe: () => (served.b += 1) },
      ]),
      prompt: "hello",
      maxRetries: 0,
      onError: ({ error }) => {
        errors.push(error);
      },
    });
    const textDone = Promise.resolve(result.text);
    await vi.advanceTimersByTimeAsync(MODEL_STREAM_IDLE_TIMEOUT_MS);
    expect(await textDone).toBe("from b");
    expect(errors).toEqual([]);
    expect(served).toEqual({ a: 0, b: 1 });
    expect(hanging.seen.signal?.aborted).toBe(true);
    expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([
      { event: "hosted_model_failover", fromCandidate: 0, code: "upstream_error" },
    ]);
  });

  describe("首个内容帧期限（firstContentMs，SIG-35 review #4）", () => {
    const FIRST_MS = 20_000;

    it("只有元数据帧就挂住 → 到首帧期限即超时（不等满空闲阈值）", async () => {
      const { model, seen } = scripted([{ type: "stream-start", warnings: [] }, "hang"]);
      const { stream } = await idleTimeoutLanguageModel(model, {
        firstContentMs: FIRST_MS,
      }).doStream({ prompt: [] });
      const reader = stream.getReader();
      expect((await reader.read()).value?.type).toBe("stream-start");
      const next = reader.read();
      await vi.advanceTimersByTimeAsync(FIRST_MS);
      expect((await next).value?.type).toBe("error");
      expect(seen.signal?.aborted).toBe(true);
    });

    it("建流本身挂住 → 到首帧期限抛 ModelCallError(upstream_error)", async () => {
      const model = new MockLanguageModelV4({ doStream: () => new Promise(() => undefined) });
      const settled = idleTimeoutLanguageModel(model, { firstContentMs: FIRST_MS })
        .doStream({ prompt: [] })
        .then(
          () => null,
          (error: unknown) => error,
        );
      await vi.advanceTimersByTimeAsync(FIRST_MS);
      expect(((await settled) as ModelCallError).code).toBe("upstream_error");
    });

    it("首个内容帧在期限内到 → 之后只按空闲阈值（间隔超过首帧期限也不超时）", async () => {
      const { model } = scripted([
        FIRST_MS - 1,
        { type: "reasoning-start", id: "r" },
        FIRST_MS + 1,
        { type: "reasoning-delta", id: "r", delta: "thinking" },
        { type: "reasoning-end", id: "r" },
        ...text("t", "answer"),
        FINISH,
      ]);
      const { stream } = await idleTimeoutLanguageModel(model, {
        firstContentMs: FIRST_MS,
      }).doStream({ prompt: [] });
      const parts = await drain(stream);
      expect(parts.some((part) => part.type === "error")).toBe(false);
      expect(parts.at(-1)?.type).toBe("finish");
    });

    it("托管双候选：首选带首帧期限挂住 → 到期限即切次选作答", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const hanging = scripted([{ type: "stream-start", warnings: [] }, "hang"]);
      const healthy = scripted([
        { type: "stream-start", warnings: [] },
        ...text("t", "from b"),
        FINISH,
      ]);
      const result = streamText({
        model: failoverLanguageModel([
          { model: metered(hanging.model, FIRST_MS), onServe: () => undefined },
          { model: metered(healthy.model), onServe: () => undefined },
        ]),
        prompt: "hello",
        maxRetries: 0,
      });
      const textDone = Promise.resolve(result.text);
      await vi.advanceTimersByTimeAsync(FIRST_MS);
      expect(await textDone).toBe("from b");
      expect(hanging.seen.signal?.aborted).toBe(true);
    });
  });
});

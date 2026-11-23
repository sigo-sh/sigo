import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";

import { ModelCallError } from "./modelCallError";

// 模型流的空闲超时（SIGLA-2086）：上游连接挂起（建流迟迟不回、或回了 200 只发 keep-alive 不出 token）时，既不报错也不结束，
// 托管故障切换也不会触发。这里给一次流式调用计时：从发起调用到第一个流帧、以及相邻两帧之间超过阈值 ⇒ 掐断上游连接，
// 流里补一帧 `ModelCallError("upstream_error")` 后收尾——它在吐出内容之前发生时，`failoverLanguageModel` 照常换下一候选；
// 单候选（BYOK）则这一轮记 `model_error`。

/**
 * 空闲阈值：推理模型长思考期间也会持续吐 reasoning 帧（算内容、会续命），90s 一帧不来视为挂起；
 * 比 harness 自带的流停滞看门狗（agents 0.33.0 `DEFAULT_STALL_TIMEOUT_MS` = 120s，按中断重试、不切换候选）先到。
 */
export const MODEL_STREAM_IDLE_TIMEOUT_MS = 90_000;

/** 流开头的元数据帧（建流即发，不代表上游已出 token）：不算首个内容帧。 */
const PREAMBLE_PARTS: ReadonlySet<LanguageModelV4StreamPart["type"]> = new Set([
  "stream-start",
  "response-metadata",
]);

export interface StreamTimeouts {
  /** 相邻两帧（含发起调用到第一帧）的空闲阈值。 */
  readonly idleMs?: number;
  /**
   * 从发起调用到第一个内容帧（元数据帧不算）的期限；null = 不另设，只按空闲阈值。给「后面还有候选可切」的候选用：
   * 上游挂住时不必等满空闲阈值，早掐早切（ADR-0312 §4）。
   */
  readonly firstContentMs?: number | null;
}

/** 给模型的流式调用包上空闲超时（及可选的首个内容帧期限）；非流式调用原样透传。 */
export function idleTimeoutLanguageModel(
  model: LanguageModelV4,
  { idleMs = MODEL_STREAM_IDLE_TIMEOUT_MS, firstContentMs = null }: StreamTimeouts = {},
): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(options),
    async doStream(options) {
      // 自己的中止信号：超时时掐断上游 fetch，不留挂着的连接；调用方的中止照常传下去。
      const local = new AbortController();
      const abortSignal =
        options.abortSignal === undefined
          ? local.signal
          : AbortSignal.any([options.abortSignal, local.signal]);
      const timedOut = () => {
        local.abort();
        return new ModelCallError("upstream_error");
      };
      // 首个内容帧到来前，每一步的期限取「空闲阈值」与「首帧期限剩余」的小者；见到内容帧后只按空闲阈值。
      const firstContentAt = firstContentMs === null ? null : Date.now() + firstContentMs;
      let contentSeen = false;
      const nextDeadline = () =>
        contentSeen || firstContentAt === null
          ? idleMs
          : Math.max(0, Math.min(idleMs, firstContentAt - Date.now()));
      const result = await withDeadline(
        model.doStream({ ...options, abortSignal }),
        nextDeadline(),
      ).catch((error: unknown) => {
        throw error instanceof DeadlineError ? timedOut() : error;
      });
      const reader = result.stream.getReader();
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async pull(controller) {
          let next: ReadableStreamReadResult<LanguageModelV4StreamPart>;
          try {
            next = await withDeadline(reader.read(), nextDeadline());
          } catch (error) {
            if (!(error instanceof DeadlineError)) throw error;
            controller.enqueue({ type: "error", error: timedOut() });
            controller.close();
            void reader.cancel().catch(() => undefined);
            return;
          }
          if (next.done) {
            controller.close();
            return;
          }
          if (!PREAMBLE_PARTS.has(next.value.type)) contentSeen = true;
          controller.enqueue(next.value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      return { ...result, stream };
    },
  };
}

/** 计时器到点的内部信号，只在本文件里被换成 `ModelCallError`。 */
class DeadlineError extends Error {}

/** `promise` 在 `ms` 内没有结果 ⇒ 以 `DeadlineError` 拒绝；有结果即清掉计时器。 */
function withDeadline<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

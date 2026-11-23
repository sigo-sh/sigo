import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";

import type { ModelErrorCode } from "@sigla/agent-tooling";

import { ModelCallError } from "./modelCallError";

// 托管路由的故障切换（ADR-0239 §2，SIGLA-1950）：有序候选里首选不可用时，同一次模型调用换下一候选，用户无感。
// 每个候选已各自包好用量中间件（价格按各自的模型算、错误已归一成 `ModelCallError`），这里只按错误码决定换不换。
// 流式：建流失败、或流在吐出任何内容之前就报错 → 换；已经吐出内容后再报错不换（半截回答不能拼另一个模型的续写）。

/**
 * 换下一候选的错误码：模型不可用 / 上游错误（中转 502、连接失败、流空闲超时都归这里）/ 限流（provider SDK 自带的重试已耗尽）。
 * 各候选用同一把 key 时（BYOK 压缩的摘要模型退回槽内模型）只认这几个：同一把 key 的失效 / 额度用完换模型也照样失败。
 */
const FAILOVER_CODES: ReadonlySet<ModelErrorCode> = new Set([
  "model_unavailable",
  "upstream_error",
  "rate_limited",
]);

/**
 * 候选各用各的 key（托管跨 provider）时另加：套餐额度用完与 key 失效（托管 OpenCode Go 的 429 / 402 与 401，ADR-0312 Decision 4，
 * SIG-39）——一家的 key 出事，下一家的 key 照样可用。
 */
const CROSS_CREDENTIAL_FAILOVER_CODES: ReadonlySet<ModelErrorCode> = new Set([
  ...FAILOVER_CODES,
  "plan_limit_reached",
  "invalid_key",
]);

/** 流开头的元数据帧：还没有任何内容，见到错误照样可以换。 */
const PREAMBLE_PARTS: ReadonlySet<LanguageModelV4StreamPart["type"]> = new Set([
  "stream-start",
  "response-metadata",
]);

export interface FailoverCandidate {
  readonly model: LanguageModelV4;
  /** 这一候选接下了这次调用（同步，在把结果交回 harness 之前）：调用方据此把 Run 记成实际服务的候选。 */
  readonly onServe: () => void;
}

function shouldFailOver(
  error: unknown,
  options: LanguageModelV4CallOptions,
  codes: ReadonlySet<ModelErrorCode>,
): boolean {
  if (options.abortSignal?.aborted === true) return false;
  return error instanceof ModelCallError && codes.has(error.code);
}

export interface FailoverOptions {
  /** 换下一候选时的日志事件名；缺省 `hosted_model_failover`（托管路由）。BYOK 摘要模型退回对话槽另起名，不混进托管信号。 */
  readonly logEvent?: string;
  /**
   * 候选共用同一把 key（BYOK 压缩的摘要模型退回槽内模型）：key 失效 / 额度用完不切——同一把 key 再打一次必然同样失败，还会重复记一次
   * 凭证错误。缺省 false（托管：候选跨 provider、各用各的平台 key）。
   */
  readonly sameCredential?: boolean;
}

/** 只有一个候选时原样返回（BYOK 对话恒如此），多个时按序故障切换。 */
export function failoverLanguageModel(
  candidates: readonly FailoverCandidate[],
  failover: FailoverOptions = {},
): LanguageModelV4 {
  const logFailover = (index: number, error: unknown) =>
    logCandidateFailover(failover.logEvent ?? "hosted_model_failover", index, error);
  const codes = failover.sameCredential === true ? FAILOVER_CODES : CROSS_CREDENTIAL_FAILOVER_CODES;
  const [first] = candidates;
  if (first === undefined) throw new Error("failover needs at least one candidate");
  if (candidates.length === 1) {
    return withServe(first);
  }
  return {
    specificationVersion: "v4",
    provider: first.model.provider,
    modelId: first.model.modelId,
    supportedUrls: first.model.supportedUrls,
    async doGenerate(options) {
      for (const [index, candidate] of candidates.entries()) {
        try {
          const result = await candidate.model.doGenerate(options);
          candidate.onServe();
          return result;
        } catch (error) {
          if (index === candidates.length - 1 || !shouldFailOver(error, options, codes))
            throw error;
          logFailover(index, error);
        }
      }
      throw new Error("unreachable");
    },
    async doStream(options) {
      for (const [index, candidate] of candidates.entries()) {
        const last = index === candidates.length - 1;
        let result;
        try {
          result = await candidate.model.doStream(options);
        } catch (error) {
          if (last || !shouldFailOver(error, options, codes)) throw error;
          logFailover(index, error);
          continue;
        }
        if (last) {
          candidate.onServe();
          return result;
        }
        const reader = result.stream.getReader();
        const head = await readHead(reader);
        if (head.error !== null && shouldFailOver(head.error, options, codes)) {
          logFailover(index, head.error);
          void reader.cancel().catch(() => undefined);
          continue;
        }
        candidate.onServe();
        return { ...result, stream: prepend(head.parts, reader) };
      }
      throw new Error("unreachable");
    },
  };
}

/** 单候选：不改调用，只在成功时报一次 `onServe`。 */
function withServe(candidate: FailoverCandidate): LanguageModelV4 {
  const { model } = candidate;
  return {
    specificationVersion: "v4",
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    async doGenerate(options) {
      const result = await model.doGenerate(options);
      candidate.onServe();
      return result;
    },
    async doStream(options) {
      const result = await model.doStream(options);
      candidate.onServe();
      return result;
    },
  };
}

/**
 * 读到第一个内容帧（或流结束 / 错误帧）为止：返回已读的帧（含那个内容帧或错误帧）；开头就是错误帧时另由 `error` 带出它——
 * 换下一候选时整段丢弃，不换时 `parts` 原样回放（错误帧仍在原位）。
 */
async function readHead(
  reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart>,
): Promise<{ parts: LanguageModelV4StreamPart[]; error: unknown }> {
  const parts: LanguageModelV4StreamPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { parts, error: null };
    if (value.type === "error") {
      return { parts: [...parts, value], error: value.error };
    }
    parts.push(value);
    if (!PREAMBLE_PARTS.has(value.type)) return { parts, error: null };
  }
}

function prepend(
  head: readonly LanguageModelV4StreamPart[],
  reader: ReadableStreamDefaultReader<LanguageModelV4StreamPart>,
): ReadableStream<LanguageModelV4StreamPart> {
  let index = 0;
  return new ReadableStream<LanguageModelV4StreamPart>({
    async pull(controller) {
      if (index < head.length) {
        controller.enqueue(head[index]!);
        index += 1;
        return;
      }
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/** 运营可见的切换事件：只有候选序号与归一错误码（不含 provider 原始错误，SIGLA-1646）。 */
function logCandidateFailover(event: string, index: number, error: unknown): void {
  console.warn(
    JSON.stringify({
      event,
      fromCandidate: index,
      code: error instanceof ModelCallError ? error.code : "unknown",
    }),
  );
}

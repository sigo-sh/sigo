// 行为 eval 的模型层（SIGLA-1839）：被测模型外包一层录放带（cassette）。
//
// - `replay`（CI 闸默认）：只按请求哈希回放已录响应，不打网；请求变了（system prompt / tool 描述 / 入参 schema / fake HL
//   出参 / 用例改了）→ 哈希不中 → 抛 `StaleCassetteError`，提示重录。改了模型看得见的任何东西都必须重跑一遍真模型、重新过阈值。
// - `record`：调真模型、把本次用到的响应整份覆盖写回（顺带清掉不再命中的旧条目）。
// - `live`：调真模型、不写盘（探索 / 换模型对比）。
// - `extend`（SIGLA-2480）：请求哈希命中已录步就复用（请求逐字相同 = 那条录像就是这份请求的真模型样本），没命中才调真模型，写回同 `record`。
//   只用于「只新增了用例 / 只有部分请求变了」：没变的用例不重新采样，免得把与本次改动无关的模型漂移带进来。改了所有用例都看得见的东西
//   （system prompt 公共段、常驻 tool 定义）时等同 `record`。
import { createHash } from "node:crypto";

import type { createLanguageModel } from "@sigla/model-access/server";

/** 录放带包的是 provider adapter 本身（要调 `doGenerate`），比 `runCase` 收的 `EvalLanguageModel` 窄。 */
export type EvalLanguageModel = ReturnType<typeof createLanguageModel>;
type CallOptions = Parameters<EvalLanguageModel["doGenerate"]>[0];
type GenerateResult = Awaited<ReturnType<EvalLanguageModel["doGenerate"]>>;

export type EvalMode = "replay" | "record" | "live" | "extend";

/** `BOT_EVAL_MODE`：缺省 / 空 = replay。 */
export function parseEvalMode(raw: string | undefined): EvalMode {
  if (raw === undefined || raw === "" || raw === "replay") return "replay";
  if (raw === "live" || raw === "record" || raw === "extend") return raw;
  throw new Error(`BOT_EVAL_MODE must be replay | live | record | extend, got "${raw}"`);
}

/** 一次模型调用的录像：只留模型输出本身（不留 HTTP 体 / 头 / 时间戳），回放时原样还给 AI SDK。 */
export interface RecordedStep {
  readonly key: string;
  readonly response: Pick<
    GenerateResult,
    "content" | "finishReason" | "usage" | "providerMetadata"
  >;
}

export class StaleCassetteError extends Error {
  /** `runCase` 不吞它：录像过期必须让闸红，不能记成「用例报错」。 */
  readonly evalFatal = true as const;

  constructor(caseId: string) {
    super(
      `eval cassette stale for case "${caseId}": the model request changed (prompt, tool definitions, fake HL output or the case). Re-record with \`pnpm -F bot eval:record\` and re-check the thresholds (see apps/bot/tests/eval/README.md).`,
    );
    this.name = "StaleCassetteError";
  }
}

/** 键序无关的 JSON（哈希用）。 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** 请求指纹：模型看得见的全部（消息 + tool 定义 + toolChoice + 采样参数），不含 abortSignal / headers。 */
export function requestKey(modelId: string, options: CallOptions): string {
  const { prompt, tools, toolChoice, temperature, maxOutputTokens, responseFormat } = options;
  return createHash("sha256")
    .update(
      stableStringify({
        modelId,
        prompt,
        tools,
        toolChoice,
        temperature,
        maxOutputTokens,
        responseFormat,
      }),
    )
    .digest("hex")
    .slice(0, 32);
}

/**
 * 一个用例的录放模型。`inner` 为 null = 纯回放。`recorded` 是该用例已录的步（回放源），`sink` 收本次实际用到的步
 *（record 模式写回）。
 */
export function cassetteModel(input: {
  readonly caseId: string;
  readonly modelId: string;
  readonly inner: EvalLanguageModel | null;
  readonly recorded: readonly RecordedStep[];
  readonly sink: RecordedStep[];
  /** `extend` 模式：命中已录步就复用，不调真模型。 */
  readonly reuseRecorded?: boolean;
}): EvalLanguageModel {
  const { caseId, modelId, inner, recorded, sink, reuseRecorded = false } = input;
  const byKey = new Map(recorded.map((step) => [step.key, step.response]));
  return {
    specificationVersion: "v4",
    provider: inner?.provider ?? "cassette",
    modelId,
    supportedUrls: {},
    doGenerate: async (options) => {
      const key = requestKey(modelId, options);
      if (inner === null) {
        const hit = byKey.get(key);
        if (hit === undefined) throw new StaleCassetteError(caseId);
        sink.push({ key, response: hit });
        return { ...hit, warnings: [] };
      }
      const reused = reuseRecorded ? byKey.get(key) : undefined;
      if (reused !== undefined) {
        sink.push({ key, response: reused });
        return { ...reused, warnings: [] };
      }
      const result = await inner.doGenerate(options);
      // 过一遍 JSON：录像与回放拿到的是同一份可序列化形状（Date / undefined 被归一）。
      const response = JSON.parse(
        JSON.stringify({
          content: result.content,
          finishReason: result.finishReason,
          usage: result.usage,
          providerMetadata: result.providerMetadata,
        }),
      ) as RecordedStep["response"];
      sink.push({ key, response });
      return { ...response, warnings: [] };
    },
    doStream: () => {
      throw new Error("eval drives the model with generateText only");
    },
  };
}

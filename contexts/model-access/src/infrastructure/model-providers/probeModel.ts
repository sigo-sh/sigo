import type { LanguageModelV4 } from "@ai-sdk/provider";
import { APICallError, generateText, RetryError, tool } from "ai";
import { z } from "zod";

import type { ModelErrorCode, ModelProvider, PresetProvider } from "@sigla/agent-tooling";

import { classifyProviderError, opencodeLogId } from "./classifyProviderError";
import { ModelCallError } from "./modelCallError";

/**
 * 验活上限：Anthropic / DeepSeek / OpenRouter / Kimi / GLM 用 `max_tokens: 1`（SIGLA-1635；Kimi、GLM 经新 adapter 重测通过，见
 * docs/spikes/bot-china-connectivity/FINDINGS.md §7）。OpenAI Responses API 的
 * `max_output_tokens` 历来拒绝 < 16 的值（参考页未写下限，未能实测），取 16——按 GPT-6 Luna 的 $0.50/M
 * 输出价，单次验活 < $0.00001。
 */
const PROBE_MAX_OUTPUT_TOKENS: Readonly<Record<PresetProvider, number>> = {
  anthropic: 1,
  openai: 16,
  deepseek: 1,
  openrouter: 1,
  kimi: 1,
  glm: 1,
  opencode_go: 1,
};

/**
 * 自定义端点的验活上限：要让模型真调一次 tool，思考模型得先想完。实测 512 时 9 个模型 27 次全部调了 tool（输出 5–93 tokens），取 1024 给
 * 思考更长的模型留余量（SIGLA-1987 §3）。
 */
const CUSTOM_PROBE_MAX_OUTPUT_TOKENS = 1024;

/** 实测单次到过 16.1 s，再慢一点就会把好 key 判成失败（SIGLA-1987）。 */
const PROBE_TIMEOUT_MS = 30_000;

/**
 * 保存前验活：用所选模型发一次**带 tool** 的最小请求（不支持 tool 的模型 / 不可用的 key 在这里就被拒）。
 * 通过返回 null，失败返回归一后的错误码。provider 侧不重试（`maxRetries: 0`）：验活要的是当下的结论。
 */
export async function probeModel(
  provider: ModelProvider,
  model: LanguageModelV4,
): Promise<ModelErrorCode | null> {
  if (provider === "custom") return probeCustomModel(model);
  try {
    await generateText({
      model,
      prompt: "ping",
      tools: {
        ping: tool({
          description: "Connectivity check. Never needs to be called.",
          inputSchema: z.object({}),
        }),
      },
      maxOutputTokens: PROBE_MAX_OUTPUT_TOKENS[provider],
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return null;
  } catch (error) {
    return classifyModelCallError(provider, error);
  }
}

/**
 * 自定义端点的验活（ADR-0241 §4，SIGLA-1987 §3）：不传 `tool_choice`（各家支持的取值互不兼容），prompt 要求调用，必须看到 tool call。1-token
 * 探针证明不了 tool 能用：悄悄忽略 `tools` 的端点也会通过。没调就算不支持——偶尔不听话的模型也会被拒，端点未经实测，宁可拒绝。
 */
async function probeCustomModel(model: LanguageModelV4): Promise<ModelErrorCode | null> {
  try {
    const result = await generateText({
      model,
      prompt: "Call the ping tool now.",
      tools: {
        ping: tool({
          description: "Connectivity check. Call it when asked.",
          inputSchema: z.object({}),
        }),
      },
      maxOutputTokens: CUSTOM_PROBE_MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return result.toolCalls.length > 0 ? null : "tool_unsupported";
  } catch (error) {
    return classifyModelCallError("custom", error);
  }
}

/** 任意一次模型调用抛出的错误 → 归一错误码（AI SDK 把 HTTP 失败包成 `APICallError`，重试耗尽再包一层）。 */
export function classifyModelCallError(provider: ModelProvider, error: unknown): ModelErrorCode {
  // 已归一过（用量中间件包过一层）：原样回，重复归一不改结论。
  if (error instanceof ModelCallError) return error.code;
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(cause) && cause.statusCode !== undefined) {
    const headers = cause.responseHeaders ?? {};
    const code = classifyProviderError(provider, {
      status: cause.statusCode,
      body: cause.responseBody,
      headers,
    });
    if (provider === "opencode_go") logOpencodeError(cause.statusCode, code, headers);
    return code;
  }
  return "upstream_error";
}

/**
 * OpenCode Go 每次出错都记 `x-opencode-log-id`（ADR-0287 §9）：排障与向 OpenCode 反馈用。只记状态码、归一错误码与 log id——
 * 错误体含 workspace id，不进日志；`MissingSessionID` 归的 `upstream_error` 是我方缺陷，同样靠这条事件告警。
 */
function logOpencodeError(
  status: number,
  code: ModelErrorCode,
  headers: Readonly<Record<string, string>>,
): void {
  console.warn(
    JSON.stringify({ event: "opencode_go_error", status, code, logId: opencodeLogId(headers) }),
  );
}

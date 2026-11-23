import { estimateTokens, textWeight, valueText } from "@sigla/agent-tooling";

// 上下文预算（ADR-0242 §6，SIGLA-2006）：CJK 感知的 token 估算、`有效上下文 = anchor + 差值`、单 tool 输出截断。
//
// - 估算只负责增量与冷启动，权威是 provider 回报的单次 `prompt_tokens`（anchor）。系数是 SIGLA-1968 的三类拟合：
//   CJK（含全角标点）0.58、ASCII 字母 0.15、其余（数字 / 符号 / 空白）0.6 每码点，线程级误差 −4.8% 到 0%，偏低估；
// - 只估线程消息，不估 system prompt 与 tool 定义：那部分算进 {@link CONTEXT_BASELINE_TOKENS}（冷启动），有 anchor 后由回报值覆盖；
// - token 数不是金融值，用整数「百分之一 token」累加，最后向上取整一次（宁高勿低）。

/**
 * system prompt + tool 定义的基线，冷启动（还没有 anchor）时加在全量估算上；有 anchor 后由回报值覆盖。
 * SIGLA-1968 实测 28 个 tool 约 15,460（带历史的用例到 16,112），当时取 16K。SIG-202 加观察点库 3 个延迟 tool 后重测
 *（2026-11-19 一次性探针：apps/bot workers 池起新 Bot 说一句「你好」，读 provider 替身记下的首个请求，回报 = 请求体按
 * SIGLA-1968 系数估算 × 1.16）：不接 venue 的常驻集 17 个 tool 约 14.4K；46 个 tool 全部加载（含本票 3 个）约 31.2K。
 * 取 17K：盖住常驻集并给少量已加载 tool 留余量，宁高勿低；已加载 tool 多时首调之后由 anchor 校准。
 */
export const CONTEXT_BASELINE_TOKENS = 17_000;

/** 单个 tool 输出的上限（估算 token）：超出截断并明说（ADR-0242 §6）。 */
export const TOOL_OUTPUT_TOKEN_LIMIT = 8_000;

/** 每次模型调用的输出上限（`maxOutputTokens`）。 */
export const MODEL_MAX_OUTPUT_TOKENS = 8_000;

/** 单 Run 增量预算：本 Run 的上下文估算比首次调用时多出这么多后，后续 tool 调用一律拒（同 `tool_budget_exceeded`）。 */
export const RUN_CONTEXT_INCREMENT_BUDGET = 48_000;

/** 最近一次 user 来源 Run 的单次调用回报（anchor），连同打 anchor 时那次调用的估算与实际回报的候选。 */
export interface ContextAnchor {
  readonly promptTokens: number;
  readonly estimateTokens: number;
  readonly provider: string;
  readonly modelId: string;
}

/**
 * 有效上下文（ADR-0242 §6，SIGLA-1968 边界）：
 * - 有 anchor 且同 provider（换模型也沿用，tokenizer 同族）：`回报值 + (当前估算 − 打 anchor 时的估算)`，压缩后差值为负、自然回落；
 * - 没有 anchor（首个 Run）或跨 provider：`基线常数 + 全量估算`；
 * - 调用失败不更新 anchor 归调用方（只在拿到回报时写），差值继续累积。
 */
export function effectiveContextTokens(input: {
  readonly anchor: ContextAnchor | null;
  readonly estimateNow: number;
  readonly provider: string;
}): number {
  const { anchor, estimateNow, provider } = input;
  if (anchor === null || anchor.provider !== provider) {
    return CONTEXT_BASELINE_TOKENS + estimateNow;
  }
  return Math.max(0, anchor.promptTokens + estimateNow - anchor.estimateTokens);
}

export const TOOL_OUTPUT_TRUNCATED_MESSAGE = `This tool output exceeded ${String(TOOL_OUTPUT_TOKEN_LIMIT)} tokens and was truncated; only the beginning is shown in partialOutput. Do not treat it as complete. If you need more, call the tool again with a narrower query (fewer items, a shorter time range, a specific coin or field).`;

export interface TruncatedToolOutput {
  readonly truncated: true;
  readonly message: string;
  /** 原输出（字符串原样，其余 JSON 序列化）的前缀。 */
  readonly partialOutput: string;
}

/**
 * 单 tool 输出截断：估算不超过 {@link TOOL_OUTPUT_TOKEN_LIMIT} 原样返回（同一引用）；超了换成 {@link TruncatedToolOutput}，
 * 整个替换值序列化后仍不超过上限（前缀按 JSON 转义后的形态计）。untrusted 包装的开标记若在前缀里，污染判定照旧命中。
 */
export function truncateToolOutput(output: unknown): unknown {
  const serialized = valueText(output);
  if (estimateTokens(JSON.stringify(serialized)) <= TOOL_OUTPUT_TOKEN_LIMIT) return output;
  const frame = JSON.stringify({
    truncated: true,
    message: TOOL_OUTPUT_TRUNCATED_MESSAGE,
    partialOutput: "",
  } satisfies TruncatedToolOutput);
  let remaining = TOOL_OUTPUT_TOKEN_LIMIT * 100 - textWeight(frame);
  let end = 0;
  for (const char of serialized) {
    // 进 JSON 后的形态（`"` → `\"`、换行 → `\n`）
    const weight = textWeight(JSON.stringify(char).slice(1, -1));
    if (weight > remaining) break;
    remaining -= weight;
    end += char.length;
  }
  return {
    truncated: true,
    message: TOOL_OUTPUT_TRUNCATED_MESSAGE,
    partialOutput: serialized.slice(0, end),
  } satisfies TruncatedToolOutput;
}

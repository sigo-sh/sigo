// 降级格式（ADR-0242 §5 / §7，SIGLA-2007）：摘要作废或硬路径摘要失败时，照常搬家，前置
// 「账本 + 上一版摘要 + 未摘要的用户原话」。欠账段保留最新、预算 2K token（只量欠账段，账本与上一版摘要各有自己的上限）；
// 下次压缩时调用方从归档读全部未摘要原文和新段一起摘要，保证最终不丢。
import { estimateTokens } from "@sigla/agent-tooling";

import type { ConstraintLedger } from "./constraintLedger";
import type { SummaryUserMessage } from "./summaryInput";
import { renderCompactionSummary, SUMMARY_BODY_SECTIONS } from "./summaryPrompt";

export const DEGRADED_DEBT_TOKEN_BUDGET = 2_000;
// eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
export const DEGRADED_DEBT_SECTION_TITLE = "未摘要的用户原话（压缩欠账，下次补上）";

// eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
const EMPTY_BODY = SUMMARY_BODY_SECTIONS.map((s) => `## ${s}\n无`).join("\n\n");
// eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
const omittedNote = (n: number) => `（更早 ${String(n)} 条省略，可回读）`;
/** 省略说明的预留：按 5 位条数估，超出前不用重算。 */
const NOTE_RESERVE = estimateTokens(`${omittedNote(99_999)}\n`);

export interface DegradedSummary {
  readonly text: string;
  readonly kept: number;
  readonly dropped: number;
}

/** 按码点截到估算不超过 `budget`，末尾加「…」。 */
function truncateToBudget(prefix: string, text: string, budget: number): string {
  let out = "";
  for (const char of text) {
    if (estimateTokens(`${prefix}${out}${char}…`) > budget) break;
    out += char;
  }
  return `${prefix}${out}…`;
}

export function degradedSummary(input: {
  readonly ledger: ConstraintLedger;
  readonly previousBody: string | null;
  /** 全部未摘要的用户原话（含上一次的欠账），按时间顺序。 */
  readonly userMessages: readonly SummaryUserMessage[];
}): DegradedSummary {
  const lines = input.userMessages.map((m) => ({ prefix: `- [${m.date}] `, text: m.text }));
  const budget = DEGRADED_DEBT_TOKEN_BUDGET - NOTE_RESERVE;
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const { prefix, text } = lines[i]!;
    const line = `${prefix}${text}`;
    // 换行按一个符号算
    const cost = estimateTokens(`${line}\n`);
    if (used + cost <= budget) {
      kept.unshift(line);
      used += cost;
      continue;
    }
    // 最新一条本身就超预算：截断它，不能一条不留
    if (kept.length === 0) kept.unshift(truncateToBudget(prefix, text, budget));
    break;
  }
  const dropped = lines.length - kept.length;
  const debtBody =
    kept.length === 0
      ? // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
        "无"
      : `${dropped > 0 ? `${omittedNote(dropped)}\n` : ""}${kept.join("\n")}`;
  const summary = renderCompactionSummary(input.ledger, input.previousBody || EMPTY_BODY);
  return {
    text: `${summary}\n\n## ${DEGRADED_DEBT_SECTION_TITLE}\n${debtBody}`,
    kept: kept.length,
    dropped,
  };
}

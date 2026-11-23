// 压缩编排的纯函数（ADR-0242 §2 / §10，SIGLA-2010）：前置给主模型的那一块、摘要输入按 Run 分组、摘要的污染。切点算法在
// `@sigla/agent-harness`（ADR-0327 §1）。
// 何时触发、摘要请求、搬家都在 application 的 `CompactionOrchestrator`；这里不碰存储。
import {
  COMPACTION_PRELUDE_HEADER,
  containsUntrustedContent,
  mergeTaintSources,
  UNATTRIBUTED_TAINT_SOURCE,
  type RunSource,
  type TaintSource,
} from "@sigla/agent-tooling";

import type { CompactionRecord } from "../../entities/compaction";
import type { SummarySegmentMessage, SummarySegmentRun } from "./summaryInput";
import { renderCompactionSummary } from "./summaryPrompt";

/** 当前压缩记录 → 前置块正文：没降级 = 账本 + 摘要正文；降级格式本身已含账本与上一版摘要。 */
export function compactionPreludeText(
  record: Pick<CompactionRecord, "summary" | "ledger" | "degraded"> &
    Partial<Pick<CompactionRecord, "usedSkills">>,
): string {
  const body = record.degraded
    ? record.summary
    : renderCompactionSummary(record.ledger, record.summary);
  const usedSkills = record.usedSkills ?? [];
  const skills =
    usedSkills.length === 0
      ? ""
      : `\n\nSkills used in this thread (their instructions are not kept here; call read_skill again before following one): ${usedSkills.join(", ")}`;
  return `${COMPACTION_PRELUDE_HEADER}\n\n${body}${skills}`;
}

/** 前置块至多列几个用过的 skill（ADR-0307 §4.3）。 */
export const COMPACTION_USED_SKILLS_MAX = 5;

/**
 * 压缩时的「本线程用过的 skill」：本次现读的最近用过（最近的在前）接上一版记录的（Run 记录过了保留期也不丢），去重后取前 5 个。
 */
export function nextCompactionUsedSkills(
  recent: readonly string[],
  previous: readonly string[],
): string[] {
  return [...new Set([...recent, ...previous])].slice(0, COMPACTION_USED_SKILLS_MAX);
}

/**
 * 当前摘要带进上下文的污染来源（ADR-0242 §10.1、ADR-0292 §1，`beforeTurn` 与 `contextTainted` 回退两处都读）：记录的来源（被压缩范围里
 * 污染 Run 的来源，或上一版的来源），或正文里竟有 untrusted 包装（校验本会作废；降级格式里的用户原话可能贴进来）——后者追不到出处，记兜底项。
 * 审批台账块随摘要前置，同样要扫（意图是模型提的结构，可能抄进了包装内容）。非空即污染。
 */
export function compactionTaintSources(
  record: Pick<CompactionRecord, "summary" | "taintSources" | "approvalLedger">,
): TaintSource[] {
  const wrapped =
    containsUntrustedContent(record.summary) || containsUntrustedContent(record.approvalLedger);
  return mergeTaintSources(record.taintSources, wrapped ? [UNATTRIBUTED_TAINT_SOURCE] : []);
}

/** 摘要输入分组要的 Run 字段。 */
export interface SegmentRunInfo {
  readonly runId: string;
  readonly source: RunSource;
  readonly startedAt: string;
  readonly tainted: boolean;
  readonly firstMessageId: string | null;
}

/**
 * 把要摘要的行（根 → 叶）按 Run 分组：一行是某个 Run 的首条消息就开新组，之后的行都归它。认不出 Run 的行（Run 记录已过保留期 /
 * 摆设行）自成一组：污染位缺失按污染算（ADR-0242 §10.3）——助手正文隔离，用户原话照留；时间取 `fallbackStartedAt`。
 */
export function groupSummarySegment(
  messages: readonly SummarySegmentMessage[],
  runs: readonly SegmentRunInfo[],
  fallbackStartedAt: string,
): SummarySegmentRun[] {
  const byFirstMessage = new Map(
    runs.flatMap((run) =>
      run.firstMessageId === null ? [] : [[run.firstMessageId, run] as const],
    ),
  );
  const groups: { run: Omit<SummarySegmentRun, "messages">; messages: SummarySegmentMessage[] }[] =
    [];
  for (const message of messages) {
    const run = byFirstMessage.get(message.id);
    const current = groups.at(-1);
    if (run !== undefined) {
      groups.push({
        run: {
          runId: run.runId,
          source: run.source,
          startedAt: run.startedAt,
          tainted: run.tainted,
        },
        messages: [message],
      });
    } else if (current === undefined) {
      groups.push({
        run: {
          runId: `unknown-${message.id}`,
          source: "user",
          startedAt: fallbackStartedAt,
          tainted: true,
        },
        messages: [message],
      });
    } else {
      current.messages.push(message);
    }
  }
  return groups.map((group) => ({ ...group.run, messages: group.messages }));
}

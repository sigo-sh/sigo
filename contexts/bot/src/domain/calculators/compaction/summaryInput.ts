// 摘要输入序列化（ADR-0242 §3 / §10，SIGLA-2007）：把要被搬走的中段变成摘要请求里 `<新的历史片段>` 的纯文本，
// 同时产出校验与账本要用的可信来源（用户原话、写动作意图与回执）。
//
// - 污染隔离按 Run 级污染位（调用方给，自定义端点等折算也归调用方）：污染 Run 的助手正文换固定占位；用户原话和写动作回执保留。
// - 网页内容（tool 输出里有 untrusted 包装段）不论 Run 是否污染，一律换「第三方内容已隔离」；其余读结果省略。占位不写域名。
// - 写动作的意图与结论读 `approvals`（不变量 10：「带修改批准」会换掉表里的意图），不读 tool part。污染 Run 的持久变更意图
//   是模型写的自由文本，只留动作与结论。
// - Routine Run 的触发消息不是用户原话；页面附件只在 metadata / data part 里，不进输入（§9）。
import { containsUntrustedContent, type RunSource } from "@sigla/agent-tooling";

import type { Approval } from "../../entities/approval";

export interface SummarySegmentPart {
  readonly type: string;
  readonly text?: string;
  readonly toolCallId?: string;
  /** `dynamic-tool` 的 tool 名；`tool-<name>` 从 type 取。 */
  readonly toolName?: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly [key: string]: unknown;
}

export interface SummarySegmentMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly parts: readonly SummarySegmentPart[];
  readonly metadata?: unknown;
}

/** 中段里的一个已结算 Run 及其消息（调用方按 Run 分好组）。 */
export interface SummarySegmentRun {
  readonly runId: string;
  readonly source: RunSource;
  /** ISO 时间；段头与条目日期都按 UTC。 */
  readonly startedAt: string;
  /**
   * 正文要不要隔离：Run 级持久污染位（`runs.tainted`），对话槽切离端点时再并上端点来源位（`runs.custom_context`，ADR-0242 §14），由调用方折算。
   */
  readonly tainted: boolean;
  readonly messages: readonly SummarySegmentMessage[];
}

export type SummaryApproval = Pick<
  Approval,
  "sourceToolCallId" | "kind" | "action" | "intent" | "status" | "result" | "decidedBy"
>;

export interface SummaryUserMessage {
  /** UTC 日期 YYYY-MM-DD。 */
  readonly date: string;
  readonly text: string;
}

export interface SummaryWriteRecord {
  readonly date: string;
  /** 意图 + 结论的序列化（数字来源）；污染 Run 的持久变更只有结论。 */
  readonly text: string;
  /** 意图与结论里所有 `oid` 字段（任意深度）。 */
  readonly oids: readonly string[];
}

export interface SummaryInput {
  readonly text: string;
  readonly userMessages: readonly SummaryUserMessage[];
  readonly writeRecords: readonly SummaryWriteRecord[];
}

// eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
export const TAINTED_ASSISTANT_PLACEHOLDER = "（正文已隔离，不进摘要）";
// eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
export const THIRD_PARTY_PLACEHOLDER = "第三方内容已隔离";

const APPROVAL_LABEL: Readonly<Record<Approval["status"], string>> = {
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  pending: "待确认",
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  approved: "已批准，执行中",
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  executed: "已执行",
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  failed: "执行失败",
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  denied: "用户拒绝",
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  expired: "过期未批",
};

function utcDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

function utcDateTime(iso: string): string {
  const s = new Date(iso).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)}`;
}

/**
 * 这个 Run 调过不可训练内容的 tool 吗（ADR-0299 §4 / §5，SIGLA-2397）：调过的在摘要输入里同污染 Run 一样隔离正文与持久变更意图——摘要模型
 * 不是不训练的模型，而只有结构化字段的读（空闲时段、只要时间的日程列表）不打污染，单靠污染位会漏。
 */
export function summaryRunReadsNoTraining(
  run: Pick<SummarySegmentRun, "messages">,
  isNoTrainingTool: (toolName: string) => boolean,
): boolean {
  return run.messages.some((message) =>
    message.parts.some((part) => {
      const name = toolNameOf(part);
      return name !== null && isNoTrainingTool(name);
    }),
  );
}

function toolNameOf(part: SummarySegmentPart): string | null {
  if (part.type === "dynamic-tool") return part.toolName ?? "tool";
  if (part.type.startsWith("tool-")) return part.type.slice("tool-".length);
  return null;
}

function json(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function collectOids(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value as unknown[]) collectOids(item, into);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "oid" && (typeof child === "string" || typeof child === "number")) {
        // HL oid 是整数；别的形状不算回执单号（也免得进正则）
        if (/^\d+$/.test(String(child))) into.add(String(child));
      } else {
        collectOids(child, into);
      }
    }
  }
}

/** 执行结果上带 `undoneAt`（画像写入被用户撤销，SIGLA-2022）。 */
function isUndone(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    typeof (result as Record<string, unknown>)["undoneAt"] === "string"
  );
}

function approvalLabel(approval: SummaryApproval): string {
  // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
  if (approval.status === "executed" && isUndone(approval.result)) return "执行后用户已撤销";
  if (approval.decidedBy === "policy" && approval.status === "executed") {
    // 画像自动写（SIGLA-2022）也是 policy 放行、当场执行，但不是策略闸：按用户原话自动保存
    // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
    return approval.kind === "persistent_change" ? "按用户原话自动保存" : "闸内自动执行";
  }
  return APPROVAL_LABEL[approval.status];
}

/**
 * 中段 → 摘要输入。`approvals` 按 `sourceToolCallId` 对上 tool part。`receipts` = 回执锚点在本段、调用却不在本段的已结算审批（调用在更早
 * 一次压缩里已搬走，当时还待确认）：结论接在锚点消息之后，否则它只在台账块里、滚出最近 N 条就静默丢了（ADR-0242 不变量 9）。调用不在本段，
 * 提它的 Run 的污染位不可知：持久变更的意图（模型写的自由文本）一律隔离，只留动作与结论；venue 写的意图是结构化参数，照留。
 */
export function serializeSummarySegment(
  runs: readonly SummarySegmentRun[],
  approvals: readonly SummaryApproval[],
  receipts: readonly (SummaryApproval & { readonly receiptAfterMessageId: string | null })[] = [],
): SummaryInput {
  const byToolCall = new Map(approvals.map((a) => [a.sourceToolCallId, a]));
  const byAnchor = new Map<string, SummaryApproval[]>();
  for (const receipt of receipts) {
    if (receipt.receiptAfterMessageId === null) continue;
    byAnchor.set(receipt.receiptAfterMessageId, [
      ...(byAnchor.get(receipt.receiptAfterMessageId) ?? []),
      receipt,
    ]);
  }
  const lines: string[] = [];
  const userMessages: SummaryUserMessage[] = [];
  const writeRecords: SummaryWriteRecord[] = [];

  for (const run of runs) {
    const date = utcDate(run.startedAt);
    // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
    const tag = run.source === "routine" ? "Routine" : "用户对话";
    lines.push(
      // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
      `=== ${utcDateTime(run.startedAt)} · ${tag}${run.tainted ? " · 读过第三方内容" : ""} ===`,
    );
    for (const message of run.messages) {
      for (const part of message.parts) {
        const toolName = toolNameOf(part);
        if (toolName !== null) {
          const approval =
            part.toolCallId === undefined ? undefined : byToolCall.get(part.toolCallId);
          if (approval === undefined) {
            const thirdParty = containsUntrustedContent(part.output);
            // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
            lines.push(`[读 ${toolName}] ${thirdParty ? THIRD_PARTY_PLACEHOLDER : "结果已省略"}`);
            continue;
          }
          // 对外写的意图（日程标题、收件人……）属于 connector 内容，一律不进摘要（ADR-0299 §4，SIGLA-2398）；污染 Run 的持久变更同样隔离
          const isolateIntent =
            approval.kind === "external_write" || (run.tainted && approval.kind !== "venue_write");
          const oids = new Set<string>();
          if (!isolateIntent) collectOids(approval.intent, oids);
          collectOids(approval.result, oids);
          const label = approvalLabel(approval);
          if (isolateIntent) {
            // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
            lines.push(`[写 ${approval.action}] 意图已隔离 用户审批：${label}`);
            writeRecords.push({ date, text: json(approval.result), oids: [...oids] });
          } else {
            const intent = json(approval.intent);
            const result = json(approval.result);
            // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
            lines.push(`[写 ${approval.action} ${intent}] 回执 ${result} 用户审批：${label}`);
            writeRecords.push({ date, text: `${intent} ${result}`, oids: [...oids] });
          }
          continue;
        }
        if (part.type !== "text" || part.text === undefined) continue;
        if (message.role === "user") {
          // Routine 的触发消息是系统写的任务，不是用户原话
          if (run.source === "routine") continue;
          // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
          lines.push(`[用户] ${part.text}`);
          userMessages.push({ date, text: part.text });
        } else if (message.role === "assistant") {
          // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
          lines.push(`[助手] ${run.tainted ? TAINTED_ASSISTANT_PLACEHOLDER : part.text}`);
        }
      }
      for (const receipt of byAnchor.get(message.id) ?? []) {
        const keepIntent = receipt.kind === "venue_write";
        const oids = new Set<string>();
        if (keepIntent) collectOids(receipt.intent, oids);
        collectOids(receipt.result, oids);
        const result = json(receipt.result);
        const label = approvalLabel(receipt);
        if (keepIntent) {
          const intent = json(receipt.intent);
          // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
          lines.push(`[回执 ${receipt.action} ${intent}] ${result} 用户审批：${label}`);
          writeRecords.push({ date, text: `${intent} ${result}`, oids: [...oids] });
        } else {
          // eslint-disable-next-line no-restricted-syntax -- 摘要模型的协议文本（中文 prompt 的段名 / 占位 / 格式），不是 UI 文案（ADR-0059 管 UI 文案）
          lines.push(`[回执 ${receipt.action}] 意图已隔离 ${result} 用户审批：${label}`);
          writeRecords.push({ date, text: result, oids: [...oids] });
        }
      }
    }
  }
  return { text: lines.join("\n"), userMessages, writeRecords };
}

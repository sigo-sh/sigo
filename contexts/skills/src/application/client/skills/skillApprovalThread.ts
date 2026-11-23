import { getToolName, isToolUIPart, type UIMessage } from "ai";

import {
  parseSkillsInContext,
  parseTaintSources,
  type SkillInContext,
  type TaintSource,
} from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import { SAVE_SKILL_TOOL } from "../../../domain/skills/usage/skillWriteProtocol";

// skills 的确认卡 / 回执行读模型读的核心线程事实：线程里的审批索引（核心 `approvalIndexOf` 的产物，结构化满足这里的形状）与 `save_skill`
// 即时输出的几个小解码。skills 不 import 核心的 `proposalModel`（ADR-0327 规则一）。

/** 整条线程的审批索引里本包读的部分：回执（状态与执行结果）+ 每张审批第一次出卡的 tool 调用。 */
export interface SkillApprovalThread {
  readonly receipts: ReadonlyMap<string, { readonly status: string; readonly result: unknown }>;
  readonly firstCall: ReadonlyMap<string, string>;
}

/** `save_skill` 的即时输出若带审批（进卡 / 当场写完）→ 审批 id；否则 null。 */
export function skillWriteApprovalIdOf(part: UIMessage["parts"][number]): string | null {
  if (!isToolUIPart(part) || getToolName(part) !== SAVE_SKILL_TOOL) return null;
  if (part.state !== "output-available") return null;
  const output: unknown = part.output;
  return isRecord(output) &&
    (output["status"] === "awaiting_approval" ||
      output["status"] === "saved" ||
      output["status"] === "not_saved") &&
    typeof output["approvalId"] === "string"
    ? output["approvalId"]
    : null;
}

/** 即时输出里的污染来源（ADR-0292 §1）：坏形状的项丢弃；没有这个键 → 空数组。 */
export function skillWriteTaintSourcesOf(output: unknown): readonly TaintSource[] {
  return isRecord(output) ? parseTaintSources(output["taintSources"]) : [];
}

/** 即时输出里的在场 skill（ADR-0307 §6.3）：坏形状的项丢弃；没有这个键 → 空数组。 */
export function skillWriteSkillsInContextOf(output: unknown): readonly SkillInContext[] {
  return isRecord(output) ? parseSkillsInContext(output["skillsInContext"]) : [];
}

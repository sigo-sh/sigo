// bot 自写 skill 的回执行读模型（SIGLA-2489，ADR-0307 §8；形态照画像记忆行 `profileMemoryModel`）：`save_skill` 当场写完（`saved`）不出
// 确认卡，在那条 bot 回答里出一行灰字——Saved / Updated skill · name vN — changeNote，修改附字段 diff 摘要。状态三选一：
// - `undone`：所有者撤销过（服务端在那张审批的执行结果上补了 `undoneAt`，回执挂在线程里）；
// - `changed`：库里这份 skill 的当前版本已高于写出的那一版（之后又被改过），撤销不再可用（`Changed since · View history`）；
// - `live`：其余——还是那一版，或库缓存比这次写入旧（刚写完、列表还没重拉：找不到这份 skill 或版本更低）。
// 只从库缓存推断「已被改过」会把刚写完的那一行误判（实测，SIGLA-2489），故缓存落后时一律按 `live`；skill 已被删 / 已被改过的撤销由服务端回
// `SKILL_CHANGED` 兜底（壳给 toast）。没写成的（`not_saved` / `rejected`）不出行：
// 模型按 tool 结果的 `message` 用一句话告诉所有者。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { isRecord } from "@sigla/shared-kernel/server";

import type { SkillSummary } from "../../../domain/skills/skillProtocol";
import {
  decodeSkillWriteOutcome,
  SAVE_SKILL_TOOL,
  type SkillWriteChange,
} from "../../../domain/skills/usage/skillWriteProtocol";
import type { SkillApprovalThread } from "./skillApprovalThread";

export interface SkillWriteNote {
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly change: SkillWriteChange;
  readonly state: "live" | "undone" | "changed";
}

/** 库里这份 skill 的当前版本已高于写出的那一版（之后又被改过）。找不到 / 更低 = 库缓存落后，不算。 */
function changedSince(change: SkillWriteChange, skills: readonly SkillSummary[]): boolean {
  const skill = skills.find((candidate) => candidate.skillId === change.skillId);
  return skill !== undefined && skill.currentVersion > change.version;
}

/**
 * 一条 bot 消息里的自写回执行（按 tool 调用顺序）。`thread` = 整条线程的审批索引（撤销后的回执在里面，执行结果以回执为准）；`skills` =
 * 现在的库列表（判 `changed`）。
 */
export function skillWriteNotesOf(
  message: UIMessage,
  thread: SkillApprovalThread,
  skills: readonly SkillSummary[] | undefined,
): SkillWriteNote[] {
  const notes: SkillWriteNote[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || part.state !== "output-available") continue;
    if (getToolName(part) !== SAVE_SKILL_TOOL) continue;
    const output: unknown = part.output;
    if (
      !isRecord(output) ||
      output["status"] !== "saved" ||
      typeof output["approvalId"] !== "string"
    )
      continue;
    const approvalId = output["approvalId"];
    // 撤销之后服务端把新结果写进回执；没有回执就用即时输出里的
    const outcome = decodeSkillWriteOutcome(
      thread.receipts.get(approvalId)?.result ?? output["result"],
    );
    if (outcome === null || !outcome.ok) continue;
    const state =
      outcome.undoneAt !== null
        ? "undone"
        : skills !== undefined && changedSince(outcome.change, skills)
          ? "changed"
          : "live";
    notes.push({ approvalId, toolCallId: part.toolCallId, change: outcome.change, state });
  }
  return notes;
}

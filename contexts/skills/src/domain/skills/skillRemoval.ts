import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { isRecord } from "@sigla/shared-kernel/server";

import { READ_SKILL_TOOL } from "../tools/readSkillTool";
import { SKILL_MENTION_REMOVED } from "./usage/skillMention";

// 硬删 skill 的线程副本清除（ADR-0307 §3.3）：线程里只有 `read_skill` 的 tool part 存着正文副本；点名 / 预载在消息上只钉
// `{ skillId, version }`，投影时按版本现取，版本随硬删删掉即渲染占位，不用改消息。bot 据此写的助手正文保留。

/** 被删 skill 在线程里的占位（与点名取不到版本时同一句）。 */
export const SKILL_REMOVED = SKILL_MENTION_REMOVED;

/**
 * 一条消息里属于这些 skill 的 `read_skill` 结果（正文或参考文件，按输出里的 `skillId` 认）换成 {@link SKILL_REMOVED}；入参与 part 留着。
 * `query` 结果、错误与清理水位换过的占位不带 `skillId`，原样。回换完的消息与换了几个；没换回 null。
 */
export function removeSkillReadCopies(
  message: UIMessage,
  skillIds: ReadonlySet<string>,
): { readonly message: UIMessage; readonly removed: number } | null {
  let removed = 0;
  const parts = message.parts.map((part): UIMessage["parts"][number] => {
    if (!isToolUIPart(part) || getToolName(part) !== READ_SKILL_TOOL) return part;
    if (part.state !== "output-available" || !isRecord(part.output)) return part;
    const skillId = part.output["skillId"];
    if (typeof skillId !== "string" || !skillIds.has(skillId)) return part;
    removed += 1;
    return { ...part, output: SKILL_REMOVED };
  });
  return removed === 0 ? null : { message: { ...message, parts }, removed };
}

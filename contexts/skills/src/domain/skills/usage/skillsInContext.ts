import { getToolName, isToolUIPart, type UIMessage } from "ai";

import {
  mergeLoadedSkills,
  SKILLS_IN_CONTEXT_MAX,
  type LoadedSkillVersion,
  type SkillInContext,
  type SkillTrust,
  type TaintSource,
} from "@sigla/agent-tooling";

import { READ_SKILL_TOOL } from "../../tools/readSkillTool";
import { skillTaintSource } from "../skillTaintSource";

// 在场 skill（ADR-0307 §6.3）：写意图快照字段 `skillsInContext`——生成这个写意图时影响过模型的 skill 版本集合。由 harness 算、随审批落库、
// 由意图结构渲染；模型的入参碰不到它（不进 `intentHash`，同污染来源）。

/** 一处 skill 版本引用（投影里的 `read_skill` 结果 / 触发消息上的点名），信任与来源种类由调用方按版本表解析。 */
export interface SkillVersionRef {
  readonly skillId: string;
  readonly version: number;
}

/**
 * 在场 skill = 本 Run 的已加载 skill 版本集合（含已被清理水位清掉正文的：集合是 Run 侧记录，不看投影）∪ 本 Run 触发消息上点名 / 预载的版本
 * ∪ 从更早 Run 带进本次投影、尚未清理或压缩的 `read_skill` 结果。同一（skillId, version）只留一项，按上面顺序保序。
 */
export function skillsInContextOf(input: {
  readonly runLoaded: readonly LoadedSkillVersion[];
  readonly trigger: readonly LoadedSkillVersion[];
  readonly projectedReads: readonly LoadedSkillVersion[];
}): SkillInContext[] {
  return mergeLoadedSkills(
    mergeLoadedSkills(input.runLoaded, input.trigger),
    input.projectedReads,
  ).slice(0, SKILLS_IN_CONTEXT_MAX);
}

/**
 * 投影里还挂着正文的 `read_skill` 结果引用到的版本。只认读到内容的结果（正文或参考文件）：清理水位换上的占位串、硬删后的占位、错误与
 * `query` 结果都不算；压缩搬走的消息本就不在投影里。
 */
export function projectedReadSkillRefs(messages: readonly UIMessage[]): SkillVersionRef[] {
  const refs: SkillVersionRef[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (!isToolUIPart(part) || getToolName(part) !== READ_SKILL_TOOL) continue;
      if (part.state !== "output-available") continue;
      const ref = readSkillOutputRef(part.output);
      if (ref !== null && !refs.some((seen) => sameVersion(seen, ref))) refs.push(ref);
    }
  }
  return refs;
}

function readSkillOutputRef(output: unknown): SkillVersionRef | null {
  if (typeof output !== "object" || output === null) return null;
  const record = output as Record<string, unknown>;
  const skillId = record["skillId"];
  const version = record["version"];
  if (typeof skillId !== "string" || skillId === "") return null;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  if (typeof record["body"] !== "string" && typeof record["content"] !== "string") return null;
  return { skillId, version };
}

function sameVersion(a: SkillVersionRef, b: SkillVersionRef): boolean {
  return a.skillId === b.skillId && a.version === b.version;
}

/** 意图审计里记的形状（§6.3）：id + 版本 + 信任，不记正文。 */
export interface SkillInContextAudit {
  readonly skillId: string;
  readonly version: number;
  readonly trust: SkillTrust;
}

export function skillsInContextAudit(items: readonly SkillInContext[]): SkillInContextAudit[] {
  return items.map((item) => ({ skillId: item.skillId, version: item.version, trust: item.trust }));
}

/** 不可信项（§6.3：并入卡上已有的污染来源列表）。 */
export function untrustedSkillsInContext(items: readonly SkillInContext[]): SkillInContext[] {
  return items.filter((item) => item.trust === "untrusted");
}

/**
 * 卡上的污染来源列表（§6.3）：审批落库的来源 ∪ 在场 skill 里不可信版本各一条 `skill`（加载即污染时通常已在，这里补漏、不重复）。
 */
export function taintSourcesWithSkills(
  taintSources: readonly TaintSource[],
  skills: readonly SkillInContext[],
): TaintSource[] {
  const merged = [...taintSources];
  for (const item of untrustedSkillsInContext(skills)) {
    const source = skillTaintSource(item.skillId, item.version);
    if (!merged.some((seen) => seen.kind === source.kind && seen.ref === source.ref)) {
      merged.push(source);
    }
  }
  return merged;
}

/** `skill` 污染来源的 `ref`（`<skillId>@<version>`）→ 版本引用，卡上据此换成 skill 名字；别的种类 / 坏形状 → null。 */
export function skillVersionRefOfTaint(source: TaintSource): SkillVersionRef | null {
  if (source.kind !== "skill") return null;
  const match = /^(.+)@([1-9]\d{0,8})$/.exec(source.ref);
  return match === null ? null : { skillId: match[1]!, version: Number.parseInt(match[2]!, 10) };
}

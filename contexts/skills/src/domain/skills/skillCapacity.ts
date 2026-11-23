import { SKILL_TOTAL_MAX_CHARS } from "./content/skillReferences";
import { skillTextLength } from "./content/skillText";
import type { SkillLibraryUsage } from "./skillProtocol";
import type { SkillDraft } from "./skillRules";

// 导入预览的容量占用与超出量（ADR-0307 §2「落库前必经预览：……容量占用」，SIGLA-2487）：这份 skill 自身（正文 + 参考资料 ≤ 200,000 字符）
// 与导入后的库（数量 ≤ 100、当前内容 ≤ 5,000,000 字符，§3.2）。只做预览提示，拒写以 DO 的配额检查为准。

/** 一份 skill 的当前内容量（码点）：正文 + 全部参考资料，与库级「当前内容」同口径。 */
export function skillContentChars(draft: Pick<SkillDraft, "body" | "references">): number {
  return draft.references.reduce(
    (sum, reference) => sum + skillTextLength(reference.content),
    skillTextLength(draft.body),
  );
}

export interface SkillCapacityLine {
  readonly used: number;
  readonly limit: number;
  /** 超出多少；0 = 没超。 */
  readonly over: number;
}

export interface SkillImportCapacity {
  readonly skill: SkillCapacityLine;
  readonly count: SkillCapacityLine;
  readonly contentChars: SkillCapacityLine;
}

function line(used: number, limit: number): SkillCapacityLine {
  return { used, limit, over: used > limit ? used - limit : 0 };
}

/**
 * 导入后的容量：新建多占一个数量；覆盖同名不加数量、当前内容换掉被覆盖 skill 的那份（`replacedChars`，没拿到详情时按 0 算——偏保守地多报）。
 */
export function skillImportCapacity(input: {
  readonly draft: Pick<SkillDraft, "body" | "references">;
  readonly usage: SkillLibraryUsage;
  /** 覆盖同名时被替换的当前内容量；新建为 null。 */
  readonly replacedChars: number | null;
}): SkillImportCapacity {
  const chars = skillContentChars(input.draft);
  const { usage } = input;
  return {
    skill: line(chars, SKILL_TOTAL_MAX_CHARS),
    count: line(usage.count + (input.replacedChars === null ? 1 : 0), usage.countLimit),
    contentChars: line(
      usage.contentChars - (input.replacedChars ?? 0) + chars,
      usage.contentCharsLimit,
    ),
  };
}

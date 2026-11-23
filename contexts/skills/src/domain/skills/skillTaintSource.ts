import { taintRef, type TaintSource } from "@sigla/agent-tooling";

// skill 的污染来源构造 helper（ADR-0292 §1 / ADR-0307 §5.1）。词表、判定与解析在 `@sigla/agent-tooling`。

/** Run 加载了一份不可信 skill 版本（ADR-0307 §5.1）：`ref` = `<skillId>@<version>`。 */
export function skillTaintSource(skillId: string, version: number): TaintSource {
  return { kind: "skill", ref: taintRef(`${skillId}@${String(version)}`) };
}

/** 粘贴导入的出处标签（上传入口用文件名）。 */
export const SKILL_IMPORT_PASTE_LABEL = "paste";

/** 版本经导入通道进库（ADR-0307 §2 / §5.1）：`ref` = `<文件名或 paste> <SHA-256>`。 */
export function skillImportTaintSource(label: string, sha256: string): TaintSource {
  return { kind: "skill_import", ref: taintRef(`${label} ${sha256}`) };
}

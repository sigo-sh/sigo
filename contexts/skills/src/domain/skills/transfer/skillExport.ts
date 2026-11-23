import { strToU8, zipSync, type Zippable } from "fflate";

import { renderSkillMarkdown, SKILL_BODY_PATH } from "../content/skillContent";
import type { SkillDraft } from "../skillRules";

// 导出（ADR-0307 §2，SIGLA-2487）：只出当前版本、只出所有者 skill；文件只写版本内容（frontmatter 即 `renderSkillMarkdown` 的规范渲染，
// 含 `sigla-title` / `sigla-requires` 与透传字段），库状态（启停、可见范围、调用方式、锁定、来源、信任、版本号）永不进文件。不可信 skill
// 照常导出。单个：有参考资料出 `<name>.zip`（包里 `<name>/SKILL.md` + `<name>/references/…`，`skills-ref validate` 要求目录名 = name），
// 否则单个 `SKILL.md`；全部导出：一个 zip、每 skill 一个 `<name>/` 文件夹。

export const SKILL_LIBRARY_EXPORT_FILE_NAME = "sigla-skills.zip";

export interface SkillExportFile {
  readonly fileName: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

/** 一份 skill 的文件（相对 skill 根）：`SKILL.md` + 按 path 排序的参考资料。 */
export function skillExportEntries(
  draft: SkillDraft,
): readonly { readonly path: string; readonly text: string }[] {
  return [
    { path: SKILL_BODY_PATH, text: renderSkillMarkdown(draft) },
    ...[...draft.references]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((reference) => ({ path: reference.path, text: `${reference.content}\n` })),
  ];
}

/** 单个导出。`at` = zip 条目的修改时间（导出时刻）。 */
export function exportSkill(draft: SkillDraft, at: Date): SkillExportFile {
  if (draft.references.length === 0) {
    return {
      fileName: SKILL_BODY_PATH,
      contentType: "text/markdown; charset=utf-8",
      bytes: strToU8(renderSkillMarkdown(draft)),
    };
  }
  return { fileName: `${draft.name}.zip`, contentType: "application/zip", bytes: zip([draft], at) };
}

/** 全部导出：每 skill 一个 `<name>/` 文件夹（库里 name 不分大小写唯一，文件夹不会撞）。 */
export function exportSkillLibrary(drafts: readonly SkillDraft[], at: Date): SkillExportFile {
  return {
    fileName: SKILL_LIBRARY_EXPORT_FILE_NAME,
    contentType: "application/zip",
    bytes: zip(drafts, at),
  };
}

function zip(drafts: readonly SkillDraft[], at: Date): Uint8Array {
  const tree: Zippable = {};
  for (const draft of drafts) {
    for (const entry of skillExportEntries(draft)) {
      tree[`${draft.name}/${entry.path}`] = [strToU8(entry.text), { mtime: at }];
    }
  }
  return zipSync(tree, { level: 6 });
}

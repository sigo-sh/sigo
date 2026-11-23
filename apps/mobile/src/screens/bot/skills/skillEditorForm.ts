// Skill 编辑器各分组共用的表单类型与字数格式（SIGLA-2495）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { useSkillEditorForm } from "@sigla/skills";
import { skillTextLength } from "@sigla/skills/shell";

export type SkillEditorFormState = ReturnType<typeof useSkillEditorForm>;

/** `已用 / 上限` 字数（码点，与服务端同口径）。 */
export function useSkillCounter(): (value: string, max: number) => string {
  const { i18n } = useLingui();
  return (value, max) =>
    i18n._(
      msg({
        message: `${ph({ used: i18n.number(skillTextLength(value)) })} / ${ph({ max: i18n.number(max) })}`,
      }),
    );
}

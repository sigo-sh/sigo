// 消息菜单「Save as skill」（ADR-0307 §8）：允许 bot 写 skill 时给消息菜单一个入口，点了把固定措辞预填进输入框；`n` 每点一次递增，
// 同一句再点也算一次新的注入。关着自写时入口不出现（undefined）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import { useBotSkillWritesEnabled } from "@sigla/skills";

export interface SaveAsSkillDraft {
  readonly text: string;
  readonly n: number;
}

export function useSaveAsSkillDraft(...args: Parameters<typeof useBotSkillWritesEnabled>): {
  readonly draft: SaveAsSkillDraft | null;
  readonly saveAsSkill: (() => void) | undefined;
} {
  const { t } = useLingui();
  const skillWrites = useBotSkillWritesEnabled(...args);
  const [draft, setDraft] = useState<SaveAsSkillDraft | null>(null);
  const saveAsSkill =
    skillWrites.data === true
      ? () =>
          setDraft((current) => ({
            text: t`Save how you did this as a skill, so you do it the same way next time.`,
            n: (current?.n ?? 0) + 1,
          }))
      : undefined;
  return { draft, saveAsSkill };
}

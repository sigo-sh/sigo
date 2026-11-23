// Bot 回复末尾「Used skills」行（ADR-0307 §11，SIGLA-2496）。长按动作走统一界面消息菜单（`ui/patterns/chat/MessageActions`）。
import { Text } from "react-native";
import { Trans } from "@lingui/react/macro";

import type { RunSummaryMetadata } from "@sigla/bot";

/** 回复末尾「Used skills」灰字行（ADR-0307 §11）：Run 收尾时定稿，数据来自 Run 的已加载 skill 版本集合。 */
export function UsedSkillsLine({ run }: { run: RunSummaryMetadata }) {
  const skills = run.usedSkills
    .map((skill) => `${skill.label} v${String(skill.version)}`)
    .join(", ");
  return (
    <Text testID={`bot-run-skills-${run.runId}`} className="pl-[16px] text-caption text-text-3">
      <Trans>Used skills: {skills}</Trans>
    </Text>
  );
}

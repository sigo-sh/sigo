// Bot 回复上与 skill 相关的子块（ADR-0307 §8 / §11，SIGLA-2489 / 2490）：自写 skill 确认卡、回复末尾「Used skills」行。
// 消息菜单「Save as skill」随统一界面走 `ChatMessageView.actionsOf`（SIG-247）。
import { Trans } from "@lingui/react/macro";

import type { RunSummaryMetadata } from "@sigla/bot";
import type { SkillWriteCard } from "@sigla/skills";

import { BotSkillWriteCard } from "./cards/BotSkillWriteCard";
import type { ProposalAnswering } from "./proposalAnswering";

/** bot 自写 skill 的确认卡（SIGLA-2490）：`save_skill` 进卡的，排在其他持久变更卡之后；卡上可补目录描述随批准一起提交。 */
export function BotSkillWriteCards({
  cards,
  botName,
  answering,
}: {
  readonly cards: readonly SkillWriteCard[];
  readonly botName: string;
  readonly answering: ProposalAnswering;
}) {
  return cards.map((card) => (
    <BotSkillWriteCard
      key={card.toolCallId}
      card={card}
      botName={botName}
      answering={
        answering.approvalId === card.approvalId
          ? answering.approved
            ? "approve"
            : "decline"
          : null
      }
      error={answering.errorFor === card.approvalId ? answering.error : null}
      onAnswer={(approved, catalogDescription) =>
        answering.onAnswer(card.approvalId, approved, undefined, undefined, catalogDescription)
      }
    />
  ));
}

/** 回复末尾「Used skills」灰字行（ADR-0307 §11）：Run 收尾时定稿，数据来自 Run 的已加载 skill 版本集合。 */
export function UsedSkillsLine({ run }: { run: RunSummaryMetadata }) {
  const skills = run.usedSkills
    .map((skill) => `${skill.label} v${String(skill.version)}`)
    .join(", ");
  return (
    <p
      data-testid={`bot-run-skills-${run.runId}`}
      className="text-muted-foreground text-label leading-4"
    >
      <Trans>Used skills: {skills}</Trans>
    </p>
  );
}

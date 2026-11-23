// bot 自写 skill 的确认卡（SIGLA-2496，ADR-0307 §8 / §7.6；`persistent_change`，24 h 截止；同 web SIGLA-2490）：新建显示全文（默认折叠前 20 行）、修改显示相对
// `baseVersion` 的字段 diff；`changeNote`、谁提的、写出后的信任与污染来源、不可训练标记。将让已启用的可信 skill 变不可信且没有目录描述时，
// 事先写明「将被停用」并给目录描述输入框（填了即保持启用）；新建不可信的同样可补。不支持带修改批准。不动钱，直接确认（同画像卡）。
// 读模型在 `@sigla/bot` 的 `skillWriteCardModel`，这里只渲染。界面文字是草稿，设计稿交付时由大佬过目（ADR-0307 §11）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useBotSkill,
  useBotSkillVersion,
  type SkillWriteCard,
  type SkillWriteCardStatus,
} from "@sigla/skills";
import {
  normalizeCatalogDescription,
  SKILL_DESCRIPTION_MAX_CHARS,
  skillWriteBodyPreview,
  skillWriteCardView,
} from "@sigla/skills/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Spinner, Tag, TextareaField } from "../../../../ui";
import { SkillDiffView } from "../../SkillDiffView";
import { useApprovalSession } from "./approvalSession";
import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import type { ProposalAnswering } from "./proposalAnswering";

export function BotSkillWriteCard({
  card,
  botName,
  answering,
  error,
  onAnswer,
}: {
  readonly card: SkillWriteCard;
  readonly botName: string;
  /** 这张卡的答复正在提交：批准 / 拒绝（另一键禁用）；没在提交 → null。 */
  readonly answering: "approve" | "decline" | null;
  readonly error: string | null;
  /** `catalogDescription` = 卡上补的目录描述（只随批准）。 */
  readonly onAnswer: (approved: boolean, catalogDescription?: string) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const approval = useApprovalSession();
  const statusText = useStatusText();
  const testID = `bot-skill-write-card-${card.toolCallId}`;
  const update = card.target.op === "update" ? card.target : null;
  const pending = card.status.kind === "pending";
  // 修改卡判「将被停用」要这份 skill 此刻的库状态；只在待确认时取
  const current = useBotSkill(
    approval?.session ?? null,
    pending ? (update?.skillId ?? null) : null,
    approval?.demand ?? ACTIVE_MARKET_DATA_DEMAND,
  ).data;
  const view = skillWriteCardView(card, current ?? null);
  const [catalog, setCatalog] = useState("");
  const normalized = catalog.trim() === "" ? null : normalizeCatalogDescription(catalog);
  const invalid = catalog.trim() !== "" && normalized === null;
  const name = card.draft.title === "" ? card.draft.name : card.draft.title;
  const max = i18n.number(SKILL_DESCRIPTION_MAX_CHARS);

  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <Text className="text-label text-text-3">
        {update === null ? t`Save this skill?` : t`Update this skill?`}
      </Text>
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={card.reasonCodes.includes("tainted_context")}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={null}
        testID={testID}
      />
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-md bg-fill-2">
          <Icon name="sparkles-outline" size={18} color={colors.foreground} />
        </View>
        <View className="min-w-0 flex-1">
          <Text testID={`${testID}-name`} className="text-body font-semibold text-foreground">
            {name}
          </Text>
          <Text className="text-label text-text-3">
            {update === null
              ? i18n._(msg({ message: `New skill · ${ph({ name: card.draft.name })}` }))
              : i18n._(
                  msg({
                    message: `${ph({ name: card.draft.name })} · v${ph({ from: update.baseVersion })} → v${ph({ to: update.baseVersion + 1 })}`,
                    comment: "Skill update card, e.g. “funding-review · v3 → v4”",
                  }),
                )}
          </Text>
        </View>
        <View testID={`${testID}-trust`}>
          <Tag tone={view.writtenTrust === "trusted" ? "up" : "warning"}>
            {view.writtenTrust === "trusted" ? t`Trusted` : t`Unverified`}
          </Tag>
        </View>
      </View>
      <Text testID={`${testID}-change-note`} className="text-body text-foreground">
        {card.changeNote}
      </Text>
      <Text className="text-label text-text-3">
        {card.origin === "user_requested"
          ? t`You asked for this in this conversation.`
          : i18n._(msg({ message: `${ph({ botName })} suggested this in this conversation.` }))}
      </Text>
      {update === null ? (
        <NewSkillBody body={card.draft.body} testID={testID} />
      ) : (
        <UpdateDiff
          card={card}
          skillId={update.skillId}
          baseVersion={update.baseVersion}
          testID={testID}
        />
      )}
      {view.writtenTrust === "untrusted" && (
        <Notice icon="shield-checkmark-outline" testID={`${testID}-untrusted-note`}>
          {t`It will be saved as unverified because this conversation read third-party content. Approving doesn’t make it trusted.`}
        </Notice>
      )}
      {view.noTraining && (
        <Notice icon="eye-off-outline" testID={`${testID}-no-training`}>
          {t`This version can’t be read by models that may retain or train on data.`}
        </Notice>
      )}
      {pending && view.willDisable && (
        <Notice icon="alert-circle-outline" testID={`${testID}-will-disable`}>
          {t`This skill will be turned off: it becomes unverified and has no catalog description. Add one below to keep it on.`}
        </Notice>
      )}
      {pending && view.offersCatalogDescription && (
        <View className="gap-1">
          <TextareaField
            testID={`${testID}-catalog-input`}
            label={t`Catalog description`}
            value={catalog}
            onChangeText={setCatalog}
            placeholder={t`In your own words: what this skill does and when bots should use it.`}
          />
          <Text className="text-caption text-text-3">
            {view.willDisable
              ? t`Optional. With it, the skill stays on.`
              : t`Optional. Without it, the new skill is saved turned off.`}
          </Text>
          {invalid && (
            <FieldError>
              {i18n._(msg({ message: `Write up to ${ph({ max })} characters.` }))}
            </FieldError>
          )}
        </View>
      )}
      {pending ? (
        <View className="flex-row gap-[8px]">
          <Button
            testID={`${testID}-decline`}
            variant="secondary"
            size="regular"
            className="flex-1"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onPress={() => onAnswer(false)}
          >
            {t`Decline`}
          </Button>
          <Button
            testID={`${testID}-confirm`}
            variant="primary"
            size="regular"
            className="flex-1"
            loading={answering === "approve"}
            disabled={answering === "decline" || invalid}
            onPress={() => onAnswer(true, normalized ?? undefined)}
          >
            {update === null ? t`Save skill` : t`Update skill`}
          </Button>
        </View>
      ) : (
        <Text testID={`${testID}-status`} className="text-caption text-muted-foreground">
          {statusText(card.status)}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

/** 新建：全文，超过 20 行默认折叠。 */
function NewSkillBody({ body, testID }: { readonly body: string; readonly testID: string }) {
  const { t, i18n } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const { preview, hiddenLines } = skillWriteBodyPreview(body);
  return (
    <View className="gap-1.5">
      <View className="rounded-md bg-fill-3 px-2.5 py-2">
        <Text testID={`${testID}-body`} className="font-mono text-caption text-foreground">
          {expanded ? body : preview}
        </Text>
      </View>
      {hiddenLines > 0 && (
        <Button
          testID={`${testID}-body-toggle`}
          variant="ghost"
          size="small"
          className="self-start"
          onPress={() => setExpanded((open) => !open)}
        >
          {expanded
            ? t`Show less`
            : i18n._(msg({ message: `Show ${ph({ count: hiddenLines })} more lines` }))}
        </Button>
      )}
    </View>
  );
}

/** 修改：相对 `baseVersion` 的字段 diff（那一版内容现取；版本不可变，取过不再拉）。 */
function UpdateDiff({
  card,
  skillId,
  baseVersion,
  testID,
}: {
  readonly card: SkillWriteCard;
  readonly skillId: string;
  readonly baseVersion: number;
  readonly testID: string;
}) {
  const { t } = useLingui();
  const approval = useApprovalSession();
  const base = useBotSkillVersion(
    approval?.session ?? null,
    skillId,
    baseVersion,
    approval?.demand ?? ACTIVE_MARKET_DATA_DEMAND,
  );
  if (base.data === undefined) {
    return base.isError ? (
      <Text className="text-label text-text-3">{t`The earlier version is no longer available.`}</Text>
    ) : (
      <View className="items-start py-1">
        <Spinner tone="neutral" accessibilityLabel={t`Loading`} />
      </View>
    );
  }
  return (
    <SkillDiffView
      older={base.data}
      newer={{ ...card.draft, title: card.draft.title === "" ? null : card.draft.title }}
      testID={`${testID}-diff`}
    />
  );
}

function Notice({
  icon,
  testID,
  children,
}: {
  readonly icon: "shield-checkmark-outline" | "eye-off-outline" | "alert-circle-outline";
  readonly testID: string;
  readonly children: string;
}) {
  const colors = useThemeColors();
  return (
    <View testID={testID} className="flex-row items-start gap-2 rounded-md bg-fill-3 px-2.5 py-2">
      <View className="mt-0.5">
        <Icon name={icon} size={14} color={colors.warning} />
      </View>
      <Text className="flex-1 text-caption text-foreground">{children}</Text>
    </View>
  );
}

function useStatusText(): (status: SkillWriteCardStatus) => string {
  const { t, i18n } = useLingui();
  return (status) => {
    switch (status.kind) {
      case "pending":
        return "";
      case "saved":
        return i18n._(
          msg({
            message: `Saved · ${ph({ name: status.change.name })} v${ph({ version: status.change.version })}`,
          }),
        );
      case "declined":
        return t`Declined`;
      case "expired":
        return t`Expired. Nothing was changed.`;
      case "failed":
        return status.error === "skill_changed"
          ? t`Not saved: the skill changed before you approved. Ask again if you still want it.`
          : t`Couldn’t save this`;
    }
  };
}

/** bot 自写 skill 的确认卡（SIGLA-2490）：`save_skill` 进卡的，排在其他确认卡之后；卡上可补目录描述随批准一起提交。 */
export function BotSkillWriteCards({
  cards,
  botName,
  answering,
}: {
  readonly cards: readonly SkillWriteCard[];
  readonly botName: string;
  readonly answering: ProposalAnswering;
}) {
  return cards.map((write) => (
    <BotSkillWriteCard
      key={write.toolCallId}
      card={write}
      botName={botName}
      answering={
        answering.approvalId === write.approvalId
          ? answering.approved
            ? "approve"
            : "decline"
          : null
      }
      error={answering.errorFor === write.approvalId ? answering.error : null}
      onAnswer={(approved, catalogDescription) =>
        answering.onAnswer(write.approvalId, approved, undefined, undefined, catalogDescription)
      }
    />
  ));
}

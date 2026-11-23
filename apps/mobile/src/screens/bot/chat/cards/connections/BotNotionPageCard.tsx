// `notion.page` 确认卡（SIGLA-2399，ADR-0290 §6，实现切片：照稿还原归 R2；对齐 web 同名卡，文案同一套源串）：Notion 的建页 / 改页
// （自有写）。卡按存下的意图渲染：卡头写连接别名与外部账号（workspace）；正文是要写进 Notion 的 markdown 原文，按纯文本显示。可先改标题 /
// 正文再批。版式沿用 Calendar 卡。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  ExternalWriteOutcome,
  NotionEditableField,
  NotionPageApprovalCard,
} from "@sigla/connectors";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Input, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

function useOutcomeText(): (card: NotionPageApprovalCard, outcome: ExternalWriteOutcome) => string {
  const { t } = useLingui();
  return (card, outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was changed.`;
    if (outcome.status === "done") {
      return card.action === "create" ? t`Page created in Notion` : t`Page updated in Notion`;
    }
    switch (outcome.failure) {
      case "unresolved":
        return t`The result is unknown and it won’t be retried. Check Notion to see whether it went through.`;
      case "not_granted":
        return t`Not done: this bot no longer has write access to this account.`;
      case "connection_unavailable":
        return t`Not done: this account needs to be reconnected.`;
      case "connector_unavailable":
        return t`Not done: Notion isn’t available right now. Nothing was changed.`;
      default:
        return t`Not done. Nothing was changed.`;
    }
  };
}

type Draft = Partial<Record<NotionEditableField, string>>;

/** 只交改过的字段（服务端按清单校验、并进存下的入参）。 */
function changedFields(
  card: NotionPageApprovalCard,
  draft: Draft,
): Readonly<Record<string, unknown>> | undefined {
  const changed: Record<string, unknown> = {};
  for (const field of card.editableFields) {
    const value = draft[field];
    if (value !== undefined && value !== (card.args[field] ?? "")) changed[field] = value;
  }
  return Object.keys(changed).length === 0 ? undefined : changed;
}

export function BotNotionPageCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: NotionPageApprovalCard;
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (
    approved: boolean,
    fields?: Readonly<Record<string, unknown>>,
    autoOwn?: boolean,
  ) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 按的是「批准并不再询问」：在途时转圈的是它。 */
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const outcomeText = useOutcomeText();
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const { args, outcome } = card;
  const testID = `bot-notion-page-${card.toolCallId}`;
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const labels: Record<NotionEditableField, string> = {
    title: t({ message: "Title", context: "notion-page" }),
    content: t({ message: "Content", context: "notion-page" }),
  };
  const rows = [
    ...(args.title === null ? [] : [{ key: "title", label: labels.title, value: args.title }]),
    ...(args.parentPageId === null
      ? []
      : [
          {
            key: "parent",
            label: t({ message: "Under page", context: "notion-page" }),
            value: args.parentPageId,
          },
        ]),
    ...(args.pageId === null
      ? []
      : [
          {
            key: "page",
            label: t({ message: "Page", context: "notion-page" }),
            value: args.pageId,
          },
        ]),
  ];
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    onAnswer(true, draft === null ? undefined : changedFields(card, draft), autoOwn || undefined);
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">
          {card.action === "create" ? t`Create this Notion page?` : t`Replace this page’s content?`}
        </Text>
        <Text testID={`${testID}-account`} className="text-caption text-text-3">
          {`${card.connection.title} · ${account}`}
        </Text>
      </View>
      <SkillsInContextRow items={card.skillsInContext} testID={testID} />
      {(card.readThirdPartyText || taintSources.length > 0 || untrustedDomains !== null) && (
        <View
          testID={`${testID}-untrusted`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="globe-outline" size={14} color={colors.warning} />
          <View className="flex-1 gap-0.5">
            <Text className="text-caption font-semibold text-foreground">
              {t`Read third-party text`}
            </Text>
            {sourcesLine !== null && <TaintSourcesLine sources={taintSources} line={sourcesLine} />}
          </View>
        </View>
      )}
      {draft === null ? (
        <View className="gap-[8px]">
          {rows.map((row) => (
            <View
              key={row.key}
              testID={`${testID}-row-${row.key}`}
              className="flex-row items-baseline justify-between gap-3"
            >
              <Text className="text-caption font-semibold text-foreground">{row.label}</Text>
              <Text className="flex-1 text-right text-caption text-foreground">{row.value}</Text>
            </View>
          ))}
          {args.content !== null && (
            <View testID={`${testID}-content`} className="rounded-md bg-fill-3 px-2.5 py-2">
              <Text className="text-caption text-foreground" numberOfLines={12}>
                {args.content}
              </Text>
            </View>
          )}
        </View>
      ) : (
        <View className="gap-[8px]" testID={`${testID}-editor`}>
          {card.editableFields.map((field) => (
            <View key={field} className="gap-[4px]">
              <Text className="text-caption font-semibold text-foreground">{labels[field]}</Text>
              <View className="rounded-md bg-fill-3 px-2.5 py-2">
                <Input
                  testID={`${testID}-edit-${field}`}
                  accessibilityLabel={labels[field]}
                  value={draft[field] ?? ""}
                  multiline={field === "content"}
                  onChangeText={(value) => setDraft({ ...draft, [field]: value })}
                />
              </View>
            </View>
          ))}
        </View>
      )}
      {card.auto && outcome === null ? null : outcome === null ? (
        <View className="gap-[8px]">
          {card.editableFields.length > 0 && draft === null && (
            <Button
              testID={`${testID}-edit`}
              variant="ghost"
              size="small"
              disabled={answering !== null}
              onPress={() =>
                setDraft(
                  Object.fromEntries(
                    card.editableFields.map((field) => [field, card.args[field] ?? ""]),
                  ),
                )
              }
            >
              {t({ message: "Edit", context: "notion-page" })}
            </Button>
          )}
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
              {t({ message: "Decline", context: "notion-page" })}
            </Button>
            <Button
              testID={`${testID}-approve`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve" && !autoPressed}
              disabled={answering !== null && !(answering === "approve" && !autoPressed)}
              onPress={() => approve(false)}
            >
              {t({ message: "Approve", context: "notion-page" })}
            </Button>
          </View>
          {card.offerAutoOwn && (
            <Button
              testID={`${testID}-approve-auto`}
              variant="ghost"
              size="small"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onPress={() => approve(true)}
            >
              {t({ message: "Approve & don’t ask again", context: "notion-page" })}
            </Button>
          )}
        </View>
      ) : (
        <Text
          testID={`${testID}-status`}
          className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
        >
          {outcomeText(card, outcome)}
        </Text>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testID={`${testID}-decided-in-telegram`}
        />
      )}
      {card.auto && (
        <Text testID={`${testID}-auto`} className="text-caption text-muted-foreground">
          {t`Done without asking: this bot is set to Auto for this account.`}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

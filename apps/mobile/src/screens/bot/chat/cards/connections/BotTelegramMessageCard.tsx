// `telegram.message` 确认卡（SIGLA-2400，ADR-0290 §6，照稿还原归设计稿票；对齐 web 同名卡，文案同一套源串）：给所有者自己的
// Telegram 发一条消息（自有写）。卡按存下的意图渲染：卡头写连接别名与 Telegram 账号；正文按纯文本显示，可先改再批。版式沿用 Notion 卡。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { ExternalWriteOutcome, TelegramMessageApprovalCard } from "@sigla/connectors";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Input, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

function useOutcomeText(): (outcome: ExternalWriteOutcome) => string {
  const { t } = useLingui();
  return (outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was sent.`;
    if (outcome.status === "done") return t`Sent to your Telegram`;
    switch (outcome.failure) {
      case "unresolved":
        return t`The result is unknown and it won’t be retried. Check Telegram to see whether it arrived.`;
      case "not_granted":
        return t`Not sent: this bot no longer has write access to this account.`;
      case "connection_unavailable":
        return t`Not sent: connect Telegram again to keep receiving messages.`;
      default:
        return t`Not sent: Telegram isn’t available right now.`;
    }
  };
}

export function BotTelegramMessageCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: TelegramMessageApprovalCard;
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
  const [draft, setDraft] = useState<string | null>(null);
  /** 按的是「批准并不再询问」：在途时转圈的是它。 */
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const outcomeText = useOutcomeText();
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const { outcome } = card;
  const testID = `bot-telegram-message-${card.toolCallId}`;
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    const fields = draft !== null && draft !== card.args.text ? { text: draft } : undefined;
    onAnswer(true, fields, autoOwn || undefined);
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">
          {t`Send this to your Telegram?`}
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
        <View testID={`${testID}-text`} className="rounded-md bg-fill-3 px-2.5 py-2">
          <Text className="text-caption text-foreground" numberOfLines={12}>
            {card.args.text}
          </Text>
        </View>
      ) : (
        <View className="rounded-md bg-fill-3 px-2.5 py-2">
          <Input
            testID={`${testID}-edit-text`}
            accessibilityLabel={t({ message: "Message", context: "telegram-message" })}
            value={draft}
            multiline
            onChangeText={setDraft}
          />
        </View>
      )}
      {card.auto && outcome === null ? null : outcome === null ? (
        <View className="gap-[8px]">
          {card.editableFields.includes("text") && draft === null && (
            <Button
              testID={`${testID}-edit`}
              variant="ghost"
              size="small"
              disabled={answering !== null}
              onPress={() => setDraft(card.args.text)}
            >
              {t({ message: "Edit", context: "telegram-message" })}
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
              {t({ message: "Decline", context: "telegram-message" })}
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
              {t({ message: "Send", context: "telegram-message" })}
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
              {t({ message: "Send & don’t ask again", context: "telegram-message" })}
            </Button>
          )}
        </View>
      ) : (
        <Text
          testID={`${testID}-status`}
          className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
        >
          {outcomeText(outcome)}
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
          {t`Sent without asking: this bot is set to Auto for this account.`}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

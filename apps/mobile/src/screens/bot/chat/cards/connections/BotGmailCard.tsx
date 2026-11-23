// Gmail 确认卡（SIGLA-2402，ADR-0290 §6 / ADR-0291 §3.6，照稿还原归设计稿票；对齐 web 同名卡，文案同一套源串）：
// - 存草稿（自有写）：收件人 / 主题 / 正文，可先改再批，可「批准并不再询问」；
// - 发草稿（发出，`gmail.send` 专用卡）：发件账号、收件人 / 抄送 / 密送、主题、正文全文、附件名；可改收件人 / 主题 / 正文后再发。
// 卡按存下的意图与预览渲染，正文按纯文本显示。版式沿用 Telegram / Calendar 卡。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { ExternalWriteOutcome, GmailApprovalCard } from "@sigla/connectors";
import { gmailEditedFields } from "@sigla/connectors/shell";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Field, FieldError, Icon, TextareaField, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

interface EmailDraft {
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
}

function useOutcomeText(
  kind: GmailApprovalCard["kind"],
): (outcome: ExternalWriteOutcome) => string {
  const { t } = useLingui();
  return (outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") {
      return kind === "send" ? t`Expired. Nothing was sent.` : t`Expired. Nothing was saved.`;
    }
    if (outcome.status === "done") {
      return kind === "send" ? t`Sent from Gmail` : t`Saved to your Gmail drafts`;
    }
    switch (outcome.failure) {
      case "unresolved":
        return t`The result is unknown and it won’t be retried. Check Gmail to see whether it went through.`;
      case "not_granted":
        return t`Not done: this bot no longer has write access to this account.`;
      case "connection_unavailable":
        return t`Not done: reconnect Gmail to continue.`;
      case "not_allowed":
        return t`Not sent: the draft changed in Gmail after you reviewed it.`;
      case "not_found":
        return t`Not sent: the draft no longer exists.`;
      default:
        return t`Not done: Gmail isn’t available right now.`;
    }
  };
}

function AddressRow({ label, addresses }: { label: string; addresses: readonly string[] }) {
  if (addresses.length === 0) return null;
  return (
    <View className="flex-row gap-2">
      <Text className="w-10 text-caption text-muted-foreground">{label}</Text>
      <Text className="flex-1 text-caption text-foreground">{addresses.join(", ")}</Text>
    </View>
  );
}

export function BotGmailCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: GmailApprovalCard;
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
  const [draft, setDraft] = useState<EmailDraft | null>(null);
  /** 按的是「批准并不再询问」：在途时转圈的是它。 */
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const send = card.kind === "send";
  const outcomeText = useOutcomeText(card.kind);
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const { outcome, email } = card;
  const testID = `bot-gmail-${card.kind}-${card.toolCallId}`;
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    onAnswer(
      true,
      draft === null ? undefined : gmailEditedFields(card, draft),
      autoOwn || undefined,
    );
  };
  const startEdit = () =>
    setDraft({
      to: email.to.join(", "),
      cc: email.cc.join(", "),
      bcc: email.bcc.join(", "),
      subject: email.subject,
      body: email.body,
    });
  /** 编辑态只在待批时出现：答过卡（含刚按下批准）就回到只读显示，显示的是回执里换过的意图。 */
  const editing = draft !== null && outcome === null ? draft : null;
  const field = (key: Exclude<keyof EmailDraft, "body">, label: string) =>
    editing !== null && card.editableFields.includes(key) ? (
      <Field
        testID={`${testID}-edit-${key}`}
        label={label}
        value={editing[key]}
        mono={false}
        {...(key === "subject" ? {} : { inputMode: "email" as const })}
        onChangeText={(value) => setDraft({ ...editing, [key]: value })}
      />
    ) : null;
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">
          {send ? t`Send this email?` : t`Save this email as a draft?`}
        </Text>
        <Text testID={`${testID}-account`} className="text-caption text-text-3">
          {`${card.connection.title} · ${account}`}
        </Text>
      </View>
      {send && (
        <View
          testID={`${testID}-send-warning`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="warning-outline" size={14} color={colors.warning} />
          <Text className="flex-1 text-caption font-semibold text-foreground">
            {t`This goes to other people and can’t be taken back once sent.`}
          </Text>
        </View>
      )}
      {card.warnings !== null && (
        <View
          testID={`${testID}-tainted-warnings`}
          className="gap-1 rounded-md bg-fill-3 px-2.5 py-2"
        >
          {card.warnings.newRecipients.map((address) => (
            <View key={`r:${address}`} className="flex-row items-start gap-1.5">
              <Icon name="warning-outline" size={14} color={colors.warning} />
              <Text className="flex-1 text-caption text-foreground">
                <Text className="font-semibold">{t`New recipient`}</Text> {address}
              </Text>
            </View>
          ))}
          {card.warnings.unverifiedLinks.map((url) => (
            <View key={`u:${url}`} className="flex-row items-start gap-1.5">
              <Icon name="warning-outline" size={14} color={colors.warning} />
              <Text className="flex-1 text-caption text-foreground">
                <Text className="font-semibold">{t`Link from an unknown source`}</Text> {url}
              </Text>
            </View>
          ))}
        </View>
      )}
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
      {editing === null ? (
        <View testID={`${testID}-email`} className="gap-1">
          {send && card.from !== null && (
            <AddressRow label={t({ message: "From", context: "gmail" })} addresses={[card.from]} />
          )}
          <AddressRow label={t({ message: "To", context: "gmail" })} addresses={email.to} />
          <AddressRow label={t({ message: "Cc", context: "gmail" })} addresses={email.cc} />
          <AddressRow label={t({ message: "Bcc", context: "gmail" })} addresses={email.bcc} />
          <Text testID={`${testID}-subject`} className="text-body font-semibold text-foreground">
            {email.subject === "" ? t`(no subject)` : email.subject}
          </Text>
          <View testID={`${testID}-body`} className="rounded-md bg-fill-3 px-2.5 py-2">
            <Text className="text-caption text-foreground">{email.body}</Text>
          </View>
          {email.attachments.map((name) => (
            <View key={name} className="flex-row items-center gap-1.5">
              <Icon name="document-text-outline" size={14} color={colors.mutedForeground} />
              <Text className="flex-1 text-caption text-foreground">{name}</Text>
            </View>
          ))}
        </View>
      ) : (
        <View className="gap-2">
          {field("to", t({ message: "To", context: "gmail" }))}
          {field("cc", t({ message: "Cc", context: "gmail" }))}
          {field("bcc", t({ message: "Bcc", context: "gmail" }))}
          {field("subject", t({ message: "Subject", context: "gmail" }))}
          {card.editableFields.includes("body") && (
            <TextareaField
              testID={`${testID}-edit-body`}
              label={t({ message: "Message", context: "gmail" })}
              value={editing.body}
              onChangeText={(body) => setDraft({ ...editing, body })}
            />
          )}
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
              onPress={startEdit}
            >
              {t({ message: "Edit", context: "gmail" })}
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
              {t({ message: "Decline", context: "gmail" })}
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
              {send
                ? t({ message: "Send", context: "gmail" })
                : t({ message: "Save draft", context: "gmail" })}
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
              {t({ message: "Save & don’t ask again", context: "gmail" })}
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
          {t`Saved without asking: this bot is set to Auto for this account.`}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

// `google_drive.file` 确认卡（SIGLA-2401，ADR-0290 §6，照稿还原归设计稿票；对齐 web 同名卡，文案同一套源串）：建 Doc / 建 Sheet / 追加行 /
// 改范围（自有写）。卡按存下的意图渲染：卡头写动作与连接别名 + 账号；已有文件写明文件名（对方内容，纯文本）与是否共享；行按原样逐行
// 显示（不解析公式）。建 Doc / 建 Sheet 可先改标题（Doc 还可改正文）再批。版式沿用 Telegram 卡。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  DriveFileApprovalCard,
  DriveWriteAction,
  ExternalWriteOutcome,
} from "@sigla/connectors";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Input, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

function useHeading(): (action: DriveWriteAction) => string {
  const { t } = useLingui();
  return (action) => {
    switch (action) {
      case "create_doc":
        return t`Create this Google Doc?`;
      case "create_sheet":
        return t`Create this Google Sheet?`;
      case "append_rows":
        return t`Add these rows to your sheet?`;
      case "update_range":
        return t`Replace these cells in your sheet?`;
    }
  };
}

function useOutcomeText(): (action: DriveWriteAction, outcome: ExternalWriteOutcome) => string {
  const { t } = useLingui();
  return (action, outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was changed.`;
    if (outcome.status === "done") {
      return action === "create_doc" || action === "create_sheet"
        ? t`Created in Google Drive`
        : t`Saved to Google Drive`;
    }
    switch (outcome.failure) {
      case "unresolved":
        return t`The result is unknown and it won’t be retried. Check Google Drive to see whether it was saved.`;
      case "not_granted":
        return t`Not saved: this bot no longer has write access to this account.`;
      case "connection_unavailable":
        return t`Not saved: reconnect Google Drive to keep using it.`;
      case "not_found":
        return t`Not saved: the file is gone or no longer chosen for this bot.`;
      case "not_allowed":
        return t`Not saved: this file is shared with others, so it isn’t changed without your confirmation.`;
      default:
        return t`Not saved: Google Drive isn’t available right now.`;
    }
  };
}

export function BotDriveFileCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: DriveFileApprovalCard;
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
  const heading = useHeading();
  const outcomeText = useOutcomeText();
  const [draft, setDraft] = useState<{ title: string; content: string } | null>(null);
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const { outcome, args } = card;
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const testID = `bot-drive-file-${card.toolCallId}`;
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    const fields: Record<string, unknown> = {};
    if (draft !== null && card.editableFields.includes("title") && draft.title !== args.title) {
      fields["title"] = draft.title;
    }
    if (
      draft !== null &&
      card.editableFields.includes("content") &&
      draft.content !== args.content
    ) {
      fields["content"] = draft.content;
    }
    onAnswer(true, Object.keys(fields).length === 0 ? undefined : fields, autoOwn || undefined);
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">{heading(card.action)}</Text>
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
      {card.file !== null && (
        <View testID={`${testID}-target`} className="gap-0.5">
          <Text className="text-label font-semibold text-foreground">{card.file.name}</Text>
          {(args.range ?? args.sheet) !== null && (
            <Text className="text-caption text-muted-foreground">{args.range ?? args.sheet}</Text>
          )}
          {card.file.shared && (
            <Text testID={`${testID}-shared`} className={`text-caption ${toneClass("warning")}`}>
              {t`This file is shared with other people. They will see the change.`}
            </Text>
          )}
        </View>
      )}
      {draft === null ? (
        <>
          {args.title !== null && (
            <Text testID={`${testID}-title`} className="text-body font-semibold text-foreground">
              {args.title}
            </Text>
          )}
          {args.content !== null && args.content !== "" && (
            <View testID={`${testID}-content`} className="rounded-md bg-fill-3 px-2.5 py-2">
              <Text className="text-caption text-foreground" numberOfLines={12}>
                {args.content}
              </Text>
            </View>
          )}
        </>
      ) : (
        <View className="gap-2 rounded-md bg-fill-3 px-2.5 py-2">
          {card.editableFields.includes("title") && (
            <Input
              testID={`${testID}-edit-title`}
              accessibilityLabel={t({ message: "Title", context: "drive-file" })}
              value={draft.title}
              onChangeText={(title) => setDraft({ ...draft, title })}
            />
          )}
          {card.editableFields.includes("content") && (
            <Input
              testID={`${testID}-edit-content`}
              accessibilityLabel={t({ message: "Content", context: "drive-file" })}
              value={draft.content}
              multiline
              onChangeText={(content) => setDraft({ ...draft, content })}
            />
          )}
        </View>
      )}
      {args.rows.length > 0 && (
        <View testID={`${testID}-rows`} className="gap-0.5 rounded-md bg-fill-3 px-2.5 py-2">
          {args.rows.map((row, rowIndex) => (
            // 行没有自己的 id、内容可能重复；卡是只读快照不会重排，按位置作键
            <Text key={rowIndex} className="font-mono text-caption text-foreground">
              {row.map(String).join("  ·  ")}
            </Text>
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
              onPress={() => setDraft({ title: args.title ?? "", content: args.content ?? "" })}
            >
              {t({ message: "Edit", context: "drive-file" })}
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
              {t({ message: "Decline", context: "drive-file" })}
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
              {t({ message: "Approve", context: "drive-file" })}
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
              {t({ message: "Approve & don’t ask again", context: "drive-file" })}
            </Button>
          )}
        </View>
      ) : (
        <Text
          testID={`${testID}-status`}
          className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
        >
          {outcomeText(card.action, outcome)}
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

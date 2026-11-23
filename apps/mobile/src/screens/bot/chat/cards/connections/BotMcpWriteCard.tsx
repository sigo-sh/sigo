// `mcp.write` 通用确认卡（SIGLA-2405，ADR-0293 §8；对齐 web 同名卡，文案同一套源串）：所有者自加 MCP 的发出 / 自有写 / 被参数闸拦下的
// 只读调用。卡按存下的意图渲染：卡头写 server origin 与 tool 名，入参 JSON 原样按纯文本显示，不可编辑。执行完只显示 server 收下 / 报错
//（`mcp.result`），不带 server 原文。版式沿用 Notion 卡。
import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { McpWriteApprovalCard } from "@sigla/connectors";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

export function BotMcpWriteCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: McpWriteApprovalCard;
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean, fields?: undefined, autoOwn?: boolean) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const { outcome } = card;
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const testID = `bot-mcp-write-${card.toolCallId}`;
  const title =
    card.level === "read"
      ? t`Allow this MCP call?`
      : card.level === "own"
        ? t`Run this MCP tool?`
        : t`Send this with an MCP tool?`;
  const outcomeText = (): string => {
    if (outcome === null) return "";
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was sent.`;
    if (outcome.status === "done") {
      return card.serverError ? t`Sent. The server reported an error.` : t`Sent to the MCP server.`;
    }
    if (outcome.failure === "unresolved") {
      return t`The result is unknown and it won’t be retried. Check the service to see whether it went through.`;
    }
    return t`Not done. Nothing was sent.`;
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text testID={`${testID}-origin`} className="text-caption text-text-3">
          {`${t`Custom MCP server`} · ${card.origin}`}
        </Text>
      </View>
      {card.moneyLocked && (
        <Text testID={`${testID}-money`} className="text-caption font-semibold text-warning">
          {t`May move money. Sigla will never run it automatically.`}
        </Text>
      )}
      {card.level === "read" && (
        <Text testID={`${testID}-args-gate`} className="text-caption font-semibold text-warning">
          {t`A read-only tool, but its input has links that didn’t appear in this conversation. They could carry your data out.`}
        </Text>
      )}
      {card.warnings !== null &&
        card.warnings.unverifiedLinks.map((link) => (
          <Text key={link} className="font-mono text-caption text-foreground">
            {link}
          </Text>
        ))}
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
      <View className="gap-[4px]">
        <Text
          testID={`${testID}-tool`}
          className="font-mono text-caption font-semibold text-foreground"
        >
          {card.tool}
        </Text>
        <View className="rounded-md bg-fill-3 px-2.5 py-2">
          <Text
            testID={`${testID}-args`}
            className="font-mono text-caption text-foreground"
            numberOfLines={16}
          >
            {card.argsJson}
          </Text>
        </View>
      </View>
      {card.auto && outcome === null ? null : outcome === null ? (
        <View className="gap-[8px]">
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
              {t({ message: "Decline", context: "mcp-write" })}
            </Button>
            <Button
              testID={`${testID}-approve`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve" && !autoPressed}
              disabled={answering !== null && !(answering === "approve" && !autoPressed)}
              onPress={() => {
                setAutoPressed(false);
                onAnswer(true);
              }}
            >
              {t({ message: "Approve", context: "mcp-write" })}
            </Button>
          </View>
          {card.offerAutoOwn && (
            <Button
              testID={`${testID}-approve-auto`}
              variant="ghost"
              size="small"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onPress={() => {
                setAutoPressed(true);
                onAnswer(true, undefined, true);
              }}
            >
              {t({ message: "Approve & don’t ask again", context: "mcp-write" })}
            </Button>
          )}
        </View>
      ) : (
        <Text
          testID={`${testID}-status`}
          className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
        >
          {outcomeText()}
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
          {t`Done without asking: this bot is set to Auto for this server.`}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

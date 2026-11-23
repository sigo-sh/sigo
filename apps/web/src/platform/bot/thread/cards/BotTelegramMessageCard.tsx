// `telegram.message` 确认卡（SIGLA-2400，ADR-0290 §6，实现切片：照稿还原归设计稿票）：给所有者自己的 Telegram 发一条消息（自有写）。
// 卡按存下的意图渲染（不是模型复述）：卡头写连接别名与 Telegram 账号；正文按纯文本显示。可先改正文再批。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import type {
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
  TelegramMessageApprovalCard,
} from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<ExternalWriteCardStatus, "pending">, unknown>;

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
  const [draft, setDraft] = useState<string | null>(null);
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const outcomeText = useOutcomeText();
  const { outcome } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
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
    <section
      data-testid={`bot-telegram-message-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">{t`Send this to your Telegram?`}</span>
        <span className="text-muted-foreground text-label" data-testid="telegram-message-account">
          {`${card.connection.title} · ${account}`}
        </span>
      </div>
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={card.readThirdPartyText}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={untrustedDomains}
      />
      {draft === null ? (
        <pre
          className="bg-fill-2 rounded-control text-label max-h-60 overflow-auto px-2.5 py-2 leading-5 whitespace-pre-wrap"
          data-testid="telegram-message-text"
        >
          {card.args.text}
        </pre>
      ) : (
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t({ message: "Message", context: "telegram-message" })}
          data-testid="telegram-message-edit-text"
        />
      )}
      {card.auto && outcome === null ? null : outcome === null || StatusIcon === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            loading={answering === "approve" && !autoPressed}
            disabled={answering !== null && !(answering === "approve" && !autoPressed)}
            onClick={() => approve(false)}
            data-testid="telegram-message-approve"
          >
            {t({ message: "Send", context: "telegram-message" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => approve(true)}
              data-testid="telegram-message-approve-auto"
            >
              {t({ message: "Send & don’t ask again", context: "telegram-message" })}
            </Button>
          )}
          {card.editableFields.includes("text") && draft === null && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={answering !== null}
              onClick={() => setDraft(card.args.text)}
              data-testid="telegram-message-edit"
            >
              {t({ message: "Edit", context: "telegram-message" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="telegram-message-decline"
          >
            {t({ message: "Decline", context: "telegram-message" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="telegram-message-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText(outcome)}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="telegram-message-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="telegram-message-auto">
          {t`Sent without asking: this bot is set to Auto for this account.`}
        </span>
      )}
      {error !== null && (
        <span className="text-destructive text-label" role="alert">
          {error}
        </span>
      )}
    </section>
  );
}

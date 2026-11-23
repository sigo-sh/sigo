// Gmail 确认卡（SIGLA-2402，ADR-0290 §6 / ADR-0291 §3.6，实现切片：照稿还原归设计稿票）：
// - 存草稿（自有写）：收件人 / 主题 / 正文，可先改再批，可「批准并自动」；
// - 发草稿（发出，`gmail.send` 专用卡）：发件账号、收件人 / 抄送 / 密送、主题、正文全文、附件名；可改收件人 / 主题 / 正文后再发；发出后无法撤回。
// 卡按存下的意图与预览渲染（不是模型复述），正文按纯文本显示。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, AlertTriangle, CheckCircle2, Clock, Paperclip, XCircle } from "lucide-react";

import type {
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
  GmailApprovalCard,
} from "@sigla/connectors";
import { gmailEditedFields } from "@sigla/connectors/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<ExternalWriteCardStatus, "pending">, unknown>;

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
    <div className="text-label flex gap-2 leading-5">
      <span className="text-muted-foreground w-12 shrink-0">{label}</span>
      <span className="min-w-0 break-all">{addresses.join(", ")}</span>
    </div>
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
  const [draft, setDraft] = useState<EmailDraft | null>(null);
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const send = card.kind === "send";
  const outcomeText = useOutcomeText(card.kind);
  const { outcome, email } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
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
  /** 编辑态只在待批时出现：答过卡就回到只读显示（显示回执里换过的意图）。 */
  const editing = draft !== null && outcome === null ? draft : null;
  const field = (key: Exclude<keyof EmailDraft, "body">, label: string) =>
    editing !== null && card.editableFields.includes(key) ? (
      <Field>
        <FieldLabel htmlFor={`gmail-${card.toolCallId}-${key}`}>{label}</FieldLabel>
        <Input
          id={`gmail-${card.toolCallId}-${key}`}
          value={editing[key]}
          onChange={(event) => setDraft({ ...editing, [key]: event.target.value })}
          data-testid={`gmail-edit-${key}`}
        />
      </Field>
    ) : null;
  return (
    <section
      data-testid={`bot-gmail-${card.kind}-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">
          {send ? t`Send this email?` : t`Save this email as a draft?`}
        </span>
        <span className="text-muted-foreground text-label" data-testid="gmail-account">
          {`${card.connection.title} · ${account}`}
        </span>
      </div>
      {send && (
        <div
          className="bg-fill-2 rounded-control flex items-start gap-2 px-2.5 py-2"
          data-testid="gmail-send-irreversible"
        >
          <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-label leading-4">
            {t`This goes to other people and can’t be taken back once sent.`}
          </span>
        </div>
      )}
      {card.warnings !== null && (
        <ul
          className="bg-fill-2 rounded-control flex flex-col gap-1 px-2.5 py-2"
          data-testid="gmail-tainted-warnings"
        >
          {card.warnings.newRecipients.map((address) => (
            <li key={`r:${address}`} className="text-label flex items-start gap-2 leading-4">
              <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">{t`New recipient`}</span> {address}
              </span>
            </li>
          ))}
          {card.warnings.unverifiedLinks.map((url) => (
            <li key={`u:${url}`} className="text-label flex items-start gap-2 leading-4">
              <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-all">
                <span className="font-semibold">{t`Link from an unknown source`}</span> {url}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={card.readThirdPartyText}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={untrustedDomains}
      />
      {editing === null ? (
        <div className="flex flex-col gap-1" data-testid="gmail-email">
          {send && card.from !== null && (
            <AddressRow label={t({ message: "From", context: "gmail" })} addresses={[card.from]} />
          )}
          <AddressRow label={t({ message: "To", context: "gmail" })} addresses={email.to} />
          <AddressRow label={t({ message: "Cc", context: "gmail" })} addresses={email.cc} />
          <AddressRow label={t({ message: "Bcc", context: "gmail" })} addresses={email.bcc} />
          <span className="text-body leading-5 font-medium" data-testid="gmail-subject">
            {email.subject === "" ? t`(no subject)` : email.subject}
          </span>
          <pre
            className="bg-fill-2 rounded-control text-label max-h-80 overflow-auto px-2.5 py-2 leading-5 whitespace-pre-wrap"
            data-testid="gmail-body"
          >
            {email.body}
          </pre>
          {email.attachments.length > 0 && (
            <ul className="flex flex-col gap-0.5" data-testid="gmail-attachments">
              {email.attachments.map((name) => (
                <li key={name} className="text-label flex items-center gap-1.5 leading-4">
                  <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-all">{name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {field("to", t({ message: "To", context: "gmail" }))}
          {field("cc", t({ message: "Cc", context: "gmail" }))}
          {field("bcc", t({ message: "Bcc", context: "gmail" }))}
          {field("subject", t({ message: "Subject", context: "gmail" }))}
          {card.editableFields.includes("body") && (
            <Field>
              <FieldLabel htmlFor={`gmail-${card.toolCallId}-body`}>
                {t({ message: "Message", context: "gmail" })}
              </FieldLabel>
              <Textarea
                id={`gmail-${card.toolCallId}-body`}
                value={editing.body}
                onChange={(event) => setDraft({ ...editing, body: event.target.value })}
                data-testid="gmail-edit-body"
              />
            </Field>
          )}
        </div>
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
            data-testid="gmail-approve"
          >
            {send
              ? t({ message: "Send", context: "gmail" })
              : t({ message: "Save draft", context: "gmail" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => approve(true)}
              data-testid="gmail-approve-auto"
            >
              {t({ message: "Save & don’t ask again", context: "gmail" })}
            </Button>
          )}
          {card.editableFields.length > 0 && draft === null && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={answering !== null}
              onClick={startEdit}
              data-testid="gmail-edit"
            >
              {t({ message: "Edit", context: "gmail" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="gmail-decline"
          >
            {t({ message: "Decline", context: "gmail" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="gmail-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText(outcome)}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="gmail-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="gmail-auto">
          {t`Saved without asking: this bot is set to Auto for this account.`}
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

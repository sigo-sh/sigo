// `notion.page` 确认卡（SIGLA-2399，ADR-0290 §6，实现切片：照稿还原归 R1）：Notion 的建页 / 改页（自有写）。卡按存下的意图渲染（不是
// 模型复述）：卡头写连接别名与外部账号（workspace）；内容是要写进 Notion 的 markdown 原文，按纯文本显示。可先改标题 / 正文再批。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import type {
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
  NotionEditableField,
  NotionPageApprovalCard,
} from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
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
  const [draft, setDraft] = useState<Draft | null>(null);
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const outcomeText = useOutcomeText();
  const { args, outcome } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const labels: Record<NotionEditableField, string> = {
    title: t({ message: "Title", context: "notion-page" }),
    content: t({ message: "Content", context: "notion-page" }),
  };
  const rows = [
    ...(args.title === null ? [] : [{ id: "title", label: labels.title, value: args.title }]),
    ...(args.parentPageId === null
      ? []
      : [
          {
            id: "parent",
            label: t({ message: "Under page", context: "notion-page" }),
            value: args.parentPageId,
          },
        ]),
    ...(args.pageId === null
      ? []
      : [
          { id: "page", label: t({ message: "Page", context: "notion-page" }), value: args.pageId },
        ]),
  ];
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    onAnswer(true, draft === null ? undefined : changedFields(card, draft), autoOwn || undefined);
  };
  return (
    <section
      data-testid={`bot-notion-page-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">
          {card.action === "create" ? t`Create this Notion page?` : t`Replace this page’s content?`}
        </span>
        <span className="text-muted-foreground text-label" data-testid="notion-page-account">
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
        <div className="flex flex-col gap-1.5">
          <ul className="flex flex-col gap-1.5">
            {rows.map((row) => (
              <li
                key={row.id}
                data-testid={`notion-page-row-${row.id}`}
                className="text-label flex items-baseline justify-between gap-3 leading-5"
              >
                <span className="shrink-0 font-medium">{row.label}</span>
                <span className="min-w-0 text-right break-all">{row.value}</span>
              </li>
            ))}
          </ul>
          {args.content !== null && (
            <pre
              className="bg-fill-2 rounded-control text-label max-h-60 overflow-auto px-2.5 py-2 leading-5 whitespace-pre-wrap"
              data-testid="notion-page-content"
            >
              {args.content}
            </pre>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2" data-testid="notion-page-editor">
          {card.editableFields.map((field) => (
            <label key={field} className="text-label flex flex-col gap-1">
              <span className="font-medium">{labels[field]}</span>
              {field === "content" ? (
                <Textarea
                  value={draft[field] ?? ""}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                  data-testid={`notion-page-edit-${field}`}
                />
              ) : (
                <Input
                  value={draft[field] ?? ""}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                  data-testid={`notion-page-edit-${field}`}
                />
              )}
            </label>
          ))}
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
            data-testid="notion-page-approve"
          >
            {t({ message: "Approve", context: "notion-page" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => approve(true)}
              data-testid="notion-page-approve-auto"
            >
              {t({ message: "Approve & don’t ask again", context: "notion-page" })}
            </Button>
          )}
          {card.editableFields.length > 0 && draft === null && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={answering !== null}
              onClick={() =>
                setDraft(
                  Object.fromEntries(
                    card.editableFields.map((field) => [field, card.args[field] ?? ""]),
                  ),
                )
              }
              data-testid="notion-page-edit"
            >
              {t({ message: "Edit", context: "notion-page" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="notion-page-decline"
          >
            {t({ message: "Decline", context: "notion-page" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="notion-page-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText(card, outcome)}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="notion-page-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="notion-page-auto">
          {t`Done without asking: this bot is set to Auto for this account.`}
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

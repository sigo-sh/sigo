// `google_drive.file` 确认卡（SIGLA-2401，ADR-0290 §6，实现切片：照稿还原归设计稿票）：建 Doc / 建 Sheet / 追加行 / 改范围（自有写）。
// 卡按存下的意图渲染（不是模型复述）：卡头写动作与连接别名 + 账号；已有文件写明文件名（对方内容，纯文本）与是否共享；行按表格显示、
// 单元格按原样（不解析公式）。建 Doc / 建 Sheet 可先改标题（Doc 还可改正文）再批。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import type {
  DriveFileApprovalCard,
  DriveWriteAction,
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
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
  const heading = useHeading();
  const outcomeText = useOutcomeText();
  const [draft, setDraft] = useState<{ title: string; content: string } | null>(null);
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const { outcome, args } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const editable = card.editableFields.length > 0;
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
    <section
      data-testid={`bot-drive-file-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">{heading(card.action)}</span>
        <span className="text-muted-foreground text-label" data-testid="drive-file-account">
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
      {card.file !== null && (
        <div className="text-label flex flex-col gap-0.5" data-testid="drive-file-target">
          <span className="font-medium">{card.file.name}</span>
          {(args.sheet !== null || args.range !== null) && (
            <span className="text-muted-foreground">{args.range ?? args.sheet}</span>
          )}
          {card.file.shared && (
            <span className="text-warning" data-testid="drive-file-shared">
              {t`This file is shared with other people. They will see the change.`}
            </span>
          )}
        </div>
      )}
      {draft === null ? (
        <>
          {args.title !== null && (
            <span className="text-body font-medium" data-testid="drive-file-title">
              {args.title}
            </span>
          )}
          {args.content !== null && args.content !== "" && (
            <pre
              className="bg-fill-2 rounded-control text-label max-h-60 overflow-auto px-2.5 py-2 leading-5 whitespace-pre-wrap"
              data-testid="drive-file-content"
            >
              {args.content}
            </pre>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          {card.editableFields.includes("title") && (
            <Input
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              aria-label={t({ message: "Title", context: "drive-file" })}
              data-testid="drive-file-edit-title"
            />
          )}
          {card.editableFields.includes("content") && (
            <Textarea
              value={draft.content}
              onChange={(event) => setDraft({ ...draft, content: event.target.value })}
              aria-label={t({ message: "Content", context: "drive-file" })}
              data-testid="drive-file-edit-content"
            />
          )}
        </div>
      )}
      {args.rows.length > 0 && (
        // 行按原样逐行显示（单元格用 · 隔开）；行没有自己的 id、内容可能重复，卡是只读快照不会重排，按位置作键
        <div
          className="bg-fill-2 rounded-control text-label flex max-h-60 flex-col overflow-auto px-2.5 py-2 font-mono leading-5"
          data-testid="drive-file-rows"
        >
          {args.rows.map((row, rowIndex) => (
            <span key={rowIndex} className="whitespace-pre">
              {row.map(String).join("  ·  ")}
            </span>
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
            data-testid="drive-file-approve"
          >
            {t({ message: "Approve", context: "drive-file" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => approve(true)}
              data-testid="drive-file-approve-auto"
            >
              {t({ message: "Approve & don’t ask again", context: "drive-file" })}
            </Button>
          )}
          {editable && draft === null && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={answering !== null}
              onClick={() => setDraft({ title: args.title ?? "", content: args.content ?? "" })}
              data-testid="drive-file-edit"
            >
              {t({ message: "Edit", context: "drive-file" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="drive-file-decline"
          >
            {t({ message: "Decline", context: "drive-file" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="drive-file-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText(card.action, outcome)}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="drive-file-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="drive-file-auto">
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

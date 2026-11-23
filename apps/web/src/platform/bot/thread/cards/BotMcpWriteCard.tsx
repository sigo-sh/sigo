// `mcp.write` 通用确认卡（SIGLA-2405，ADR-0293 §8，实现切片：照稿还原归设计稿票）：所有者自加 MCP 的发出 / 自有写 / 被参数闸拦下的只读
// 调用。卡按存下的意图渲染（不是模型复述）：卡头写 server origin 与 tool 名，入参 JSON 原样按纯文本显示，不可编辑。疑似动钱的标「可能动用资金」；
// 参数闸拦下的标「只读 tool，但参数含来路不明的链接」并列出链接。执行完只显示 server 收下 / 报错（`mcp.result`），不带 server 原文。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import type { ExternalWriteCardStatus, McpWriteApprovalCard } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<ExternalWriteCardStatus, "pending">, unknown>;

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
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const { outcome } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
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
    <section
      data-testid={`bot-mcp-write-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">{title}</span>
        <span className="text-muted-foreground text-label break-all" data-testid="mcp-write-origin">
          {`${t`Custom MCP server`} · ${card.origin}`}
        </span>
      </div>
      {card.moneyLocked && (
        <span className="text-warning text-label font-medium" data-testid="mcp-write-money">
          {t`May move money. Sigla will never run it automatically.`}
        </span>
      )}
      {card.level === "read" && (
        <span className="text-warning text-label font-medium" data-testid="mcp-write-args-gate">
          {t`A read-only tool, but its input has links that didn’t appear in this conversation. They could carry your data out.`}
        </span>
      )}
      {card.warnings !== null && card.warnings.unverifiedLinks.length > 0 && (
        <ul className="text-label flex flex-col gap-0.5" data-testid="mcp-write-links">
          {card.warnings.unverifiedLinks.map((link) => (
            <li key={link} className="font-mono break-all">
              {link}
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
      <div className="flex flex-col gap-1">
        <span className="text-label font-mono font-medium break-all" data-testid="mcp-write-tool">
          {card.tool}
        </span>
        <pre
          className="bg-fill-2 rounded-control text-label max-h-60 overflow-auto px-2.5 py-2 leading-5 break-all whitespace-pre-wrap"
          data-testid="mcp-write-args"
        >
          {card.argsJson}
        </pre>
      </div>
      {card.auto && outcome === null ? null : outcome === null || StatusIcon === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            loading={answering === "approve" && !autoPressed}
            disabled={answering !== null && !(answering === "approve" && !autoPressed)}
            onClick={() => {
              setAutoPressed(false);
              onAnswer(true);
            }}
            data-testid="mcp-write-approve"
          >
            {t({ message: "Approve", context: "mcp-write" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => {
                setAutoPressed(true);
                onAnswer(true, undefined, true);
              }}
              data-testid="mcp-write-approve-auto"
            >
              {t({ message: "Approve & don’t ask again", context: "mcp-write" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="mcp-write-decline"
          >
            {t({ message: "Decline", context: "mcp-write" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="mcp-write-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText()}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="mcp-write-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="mcp-write-auto">
          {t`Done without asking: this bot is set to Auto for this server.`}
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

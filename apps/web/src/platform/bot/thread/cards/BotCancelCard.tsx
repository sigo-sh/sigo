// 撤单确认卡 + 回执行（SIGLA-1836，ADR-0218 §3）：`hl__cancel_orders` 只建审批，卡按服务端的 oid / twapId 快照 + 预览行渲染
//（不是模型复述），确认后只撤快照里的单；结算后逐笔出结论（撤掉 / 撤前部分成交 / 已成交 / 已撤）。数值照抄、只加千分位。
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  CancelApprovalCard,
  CancelApprovalStatus,
  CancelCardRow,
  CancelFailureCode,
  CancelReceiptCard,
} from "@sigla/trade-execution";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { useConfirmNoticeText } from "./confirmNoticeCopy";
import { ConfirmOnPhoneNotice } from "./ConfirmOnPhoneNotice";
import { WebhookApprovalHeaderBlock } from "./WebhookApprovalHeader";

type CancelRowDetail = NonNullable<CancelCardRow["detail"]>;

function useSideLabel(): (detail: CancelRowDetail) => string {
  const { t } = useLingui();
  return (detail) =>
    detail.marketType === "spot"
      ? detail.side === "buy"
        ? t({ message: "Buy", context: "bot-order-side" })
        : t({ message: "Sell", context: "bot-order-side" })
      : detail.side === "buy"
        ? t({ message: "Long", context: "bot-order-side" })
        : t({ message: "Short", context: "bot-order-side" });
}

/** 「Limit 0.001 @ 90,000」/「Stop Market 0.1 · trigger 48,000」/「TWAP 0.01」。 */
function useRowText(): (row: CancelCardRow) => string {
  const { t } = useLingui();
  const sideLabel = useSideLabel();
  return (row) => {
    const detail = row.detail;
    if (detail === null)
      return row.kind === "twap" ? t`TWAP` : t({ message: "Order", context: "order-noun" });
    const type = detail.orderType ?? t`TWAP`;
    const size = withThousands(detail.size);
    const price =
      detail.triggerPx !== null
        ? ` · ${t`trigger`} ${withThousands(detail.triggerPx)}`
        : detail.limitPx !== null && detail.kind === "order"
          ? ` @ ${withThousands(detail.limitPx)}`
          : "";
    return `${sideLabel(detail)} ${type} ${size}${price}`;
  };
}

/** 每笔结论的一句话。 */
function useTargetText(): (row: CancelCardRow) => string | null {
  const { t, i18n } = useLingui();
  return (row) => {
    switch (row.outcome?.status) {
      case undefined:
        return null;
      case "cancelled":
        return row.partialFillSize === null
          ? t`Cancelled`
          : i18n._(
              msg({
                message: `Cancelled after ${ph({ size: withThousands(row.partialFillSize) })} filled`,
              }),
            );
      case "filled":
        return t`Already filled`;
      case "already_cancelled":
        return t`Already cancelled`;
      case "triggered":
        return t`Already triggered`;
      case "still_open":
        return t`Still open`;
      case "unknown":
        return t`Unconfirmed. Check your open orders.`;
    }
  };
}

/** 整张卡没撤成 / 被拒 / 过期时的一句话。 */
function useFailureText(): (status: CancelApprovalStatus, failure?: CancelFailureCode) => string {
  const { t } = useLingui();
  return (status, failure) => {
    if (status === "declined") return t`Declined`;
    if (status === "expired") return t`Expired. Nothing was cancelled.`;
    switch (failure) {
      case "delegation_required":
      case "delegation_invalid":
        return t`Not cancelled: bot trading is off. Turn it on from your phone.`;
      case "kill_switch":
        return t`Not cancelled: bot trading is stopped. Resume it from your phone.`;
      case "daily_action_budget":
        return t`Not cancelled: the bot used today’s trading budget`;
      case "minute_action_limit":
        return t`Not cancelled: too many bot actions this minute. Try again shortly.`;
      case "submission_unresolved":
      case "interrupted":
        return t`Sent, but the result is unconfirmed. Check your open orders before trying again.`;
      default:
        return t`Not cancelled`;
    }
  };
}

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<CancelApprovalStatus, "pending">, unknown>;

/** 回执行：一张撤单审批结算了。「Cancel · 2 orders」+ 撤掉几笔。 */
export function BotCancelReceipt({ card }: { card: CancelReceiptCard }) {
  const { t, i18n } = useLingui();
  const failureText = useFailureText();
  const StatusIcon = STATUS_ICON[card.outcome.status];
  const done = card.outcome.status === "done";
  return (
    <div
      data-testid={`bot-approval-receipt-${card.approvalId}`}
      className="bg-fill-2 rounded-container flex max-w-[560px] flex-col gap-1 px-3 py-2"
    >
      <span className="text-label leading-4 break-words">
        <span className="font-medium">
          {t({ message: "Cancel", context: "bot-cancel-receipt" })}
        </span>
        {" · "}
        <Plural value={card.total} one="# order" other="# orders" />
      </span>
      <span className="flex items-center gap-2">
        <StatusIcon
          className={cn("size-3.5 shrink-0", done ? "text-long" : "text-muted-foreground")}
          aria-hidden="true"
        />
        <span className="text-muted-foreground text-label leading-4">
          {done
            ? i18n._(
                msg({
                  message: `${ph({ cancelled: card.cancelled })} of ${ph({ total: card.total })} cancelled`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </span>
      </span>
    </div>
  );
}

export function BotCancelApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: CancelApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const rowText = useRowText();
  const targetText = useTargetText();
  const failureText = useFailureText();
  const count = card.rows.length;
  const title = card.auto ? (
    t`Cancelled within your auto-trading limits`
  ) : card.intent.selection === "all" ? (
    <Plural value={count} one="Cancel all # open order?" other="Cancel all # open orders?" />
  ) : (
    <Plural value={count} one="Cancel # order?" other="Cancel # orders?" />
  );
  return (
    <section
      data-testid={`bot-cancel-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-body leading-5 font-medium">{title}</span>
      {card.status === "pending" && card.confirmNotice !== null && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="cancel-routine-notice"
        >
          {confirmNoticeText(card.confirmNotice)}
        </span>
      )}
      {card.webhook !== null && <WebhookApprovalHeaderBlock header={card.webhook} />}
      <ApprovalSourceBlock
        executionTargets={card.executionTargets}
        readThirdPartyText={card.readThirdPartyText}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={untrustedDomains}
      />
      <ul className="flex flex-col gap-1.5">
        {card.rows.map((row) => {
          const result = targetText(row);
          return (
            <li
              key={`${row.kind}:${String(row.id)}`}
              data-testid={`cancel-row-${String(row.id)}`}
              className="text-label flex flex-col leading-5"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">
                  {row.label}
                  {row.detail?.reduceOnly === true ? ` · ${t`Reduce only`}` : ""}
                </span>
                <span className="text-right tabular-nums">{rowText(row)}</span>
              </span>
              {result !== null && (
                <span
                  className="text-muted-foreground"
                  data-testid={`cancel-row-${String(row.id)}-status`}
                >
                  {result}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <span className="text-muted-foreground text-label leading-4">
        {card.intent.network === "testnet" ? `${t`Testnet`} · ` : ""}
        {t`Only these orders are cancelled; orders placed later stay open.`}
      </span>
      {card.status === "pending" && card.auto ? (
        <span className="text-muted-foreground text-label leading-4" data-testid="cancel-status">
          {t`Cancelling… the result will appear here shortly.`}
        </span>
      ) : card.status === "pending" && card.deadline !== null ? (
        <>
          <span className="text-muted-foreground text-label leading-4">
            {i18n._(
              msg({
                message: `Expires at ${ph({ time: formatClockTime(Date.parse(card.deadline), i18n.locale) })}.`,
              }),
            )}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {/* 资金写只认手机批准（ADR-0306 §7，SIG-186）：这里只能拒绝 */}
            <ConfirmOnPhoneNotice testId="cancel-confirm-on-phone" />
            <Button
              type="button"
              size="small"
              variant="ghost"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onClick={() => onAnswer(false)}
              data-testid="cancel-decline"
            >
              {t`Decline`}
            </Button>
          </div>
        </>
      ) : (
        card.outcome !== null &&
        card.outcome.status !== "done" && (
          <span className="text-muted-foreground text-label leading-4" data-testid="cancel-status">
            {failureText(card.outcome.status, card.outcome.failure)}
          </span>
        )
      )}
      {error !== null && (
        <span role="alert" className="text-destructive text-label leading-4">
          {error}
        </span>
      )}
    </section>
  );
}

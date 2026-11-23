// 改单确认卡 + 回执行（SIGLA-1837，ADR-0218 §3）：`hl__modify_order` 只建审批，卡按服务端的原单快照 + 报价 wire 值逐笔渲染「原值 → 新值」
//（不是模型复述），整批一张卡、确认一次；结算后逐笔出结论（改成 / 改前已不在 / 被拒原单仍在 / 被拒且原单已被撤）。数值照抄、只加千分位。
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  ModifyApprovalCard,
  ModifyApprovalStatus,
  ModifyCardRow,
  ModifyChange,
  ModifyFailureCode,
  ModifyReceiptCard,
} from "@sigla/trade-execution";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { useConfirmNoticeText } from "./confirmNoticeCopy";
import { ConfirmOnPhoneNotice } from "./ConfirmOnPhoneNotice";
import { WebhookApprovalHeaderBlock } from "./WebhookApprovalHeader";

function useSideLabel(): (row: ModifyCardRow) => string {
  const { t } = useLingui();
  return ({ direction }) => {
    switch (direction) {
      case "buy":
        return t({ message: "Buy", context: "bot-order-side" });
      case "sell":
        return t({ message: "Sell", context: "bot-order-side" });
      case "long":
        return t({ message: "Long", context: "bot-order-side" });
      case "short":
        return t({ message: "Short", context: "bot-order-side" });
    }
  };
}

function useChangeLabel(): (change: ModifyChange) => string {
  const { t } = useLingui();
  return (change) => {
    switch (change.field) {
      case "limitPx":
        return t`Price`;
      case "size":
        return t`Size`;
      case "triggerPx":
        return t`Trigger price`;
    }
  };
}

/** 每笔结论的一句话。 */
function useOutcomeText(): (row: ModifyCardRow) => string | null {
  const { t } = useLingui();
  return (row) => {
    switch (row.outcome?.status) {
      case undefined:
        return null;
      case "modified":
        return t`Modified`;
      case "not_open":
        return t`Already filled or cancelled`;
      case "rejected_kept":
        return t`Rejected. The original order is still open.`;
      case "rejected_cancelled":
        return t`Rejected. Hyperliquid had already cancelled the original order.`;
      case "unknown":
        return t`Unconfirmed. Check your open orders.`;
    }
  };
}

function useFailureText(): (status: ModifyApprovalStatus, failure?: ModifyFailureCode) => string {
  const { t } = useLingui();
  return (status, failure) => {
    if (status === "declined") return t`Declined`;
    if (status === "expired") return t`Expired. Nothing was changed.`;
    switch (failure) {
      case "price_moved":
        return t`Not changed: the price moved. Ask again.`;
      case "submission_unresolved":
      case "interrupted":
        return t`Sent, but the result is unconfirmed. Check your open orders before trying again.`;
      default:
        return t`Not changed`;
    }
  };
}

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<ModifyApprovalStatus, "pending">, unknown>;

/** 回执行：一张改单审批结算了。「Modify · 2 orders」+ 改成几笔。 */
export function BotModifyReceipt({ card }: { card: ModifyReceiptCard }) {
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
          {t({ message: "Modify", context: "bot-modify-receipt" })}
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
                  message: `${ph({ modified: card.modified })} of ${ph({ total: card.total })} modified`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </span>
      </span>
    </div>
  );
}

export function BotModifyApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: ModifyApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const sideLabel = useSideLabel();
  const changeLabel = useChangeLabel();
  const outcomeText = useOutcomeText();
  const failureText = useFailureText();
  const count = card.rows.length;
  return (
    <section
      data-testid={`bot-modify-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-body leading-5 font-medium">
        {card.auto ? (
          t`Modified within your auto-trading limits`
        ) : (
          <Plural value={count} one="Modify # order?" other="Modify # orders?" />
        )}
      </span>
      {card.status === "pending" && card.confirmNotice !== null && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="modify-routine-notice"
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
      <ul className="flex flex-col gap-2">
        {card.rows.map((row) => {
          const result = outcomeText(row);
          return (
            <li
              key={row.oid}
              data-testid={`modify-row-${String(row.oid)}`}
              className="text-label flex flex-col gap-0.5 leading-5"
            >
              <span className="font-medium">
                {row.label} · {sideLabel(row)} {row.target.orderType}
                {row.target.reduceOnly ? ` · ${t`Reduce only`}` : ""}
              </span>
              {row.changes.map((change) => (
                <span key={change.field} className="flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">{changeLabel(change)}</span>
                  <span className="text-right tabular-nums">
                    {change.from === null ? "—" : withThousands(change.from)}
                    {" → "}
                    {withThousands(change.to)}
                  </span>
                </span>
              ))}
              {result !== null && (
                <span
                  className={cn(
                    "text-muted-foreground",
                    row.outcome?.status === "rejected_cancelled" && "text-destructive",
                  )}
                  data-testid={`modify-row-${String(row.oid)}-status`}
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
        {t`Hyperliquid replaces each order with a new one (new order ID).`}
      </span>
      {card.status === "pending" && card.auto ? (
        <span className="text-muted-foreground text-label leading-4" data-testid="modify-status">
          {t`Modifying… the result will appear here shortly.`}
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
            <ConfirmOnPhoneNotice testId="modify-confirm-on-phone" />
            <Button
              type="button"
              size="small"
              variant="ghost"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onClick={() => onAnswer(false)}
              data-testid="modify-decline"
            >
              {t`Decline`}
            </Button>
          </div>
        </>
      ) : (
        card.outcome !== null &&
        card.outcome.status !== "done" && (
          <span className="text-muted-foreground text-label leading-4" data-testid="modify-status">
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

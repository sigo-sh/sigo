// 下单 / 平仓确认卡 + 回执行（SIGLA-1832 / 1836，ADR-0218 §3）：`hl__place_order` / `hl__close_position` 只建审批，卡按服务端的意图 + 报价快照渲染（不是模型复述），
// 确认后服务端现价重报、重跑闸再签名提交。资金写只认手机批准，web / 桌面只能拒绝（ADR-0306 §7，SIG-186）。数值照抄快照、只加千分位。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  OrderApprovalCard,
  OrderApprovalStatus,
  OrderOutcome,
  OrderReceiptCard,
} from "@sigla/trade-execution";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { useConfirmNoticeText } from "./confirmNoticeCopy";
import { ConfirmOnPhoneNotice } from "./ConfirmOnPhoneNotice";
import { WebhookApprovalHeaderBlock } from "./WebhookApprovalHeader";

type HlOrderIntent = OrderApprovalCard["intent"];

function useSideLabel(): (intent: HlOrderIntent, closes: OrderApprovalCard["closes"]) => string {
  const { t } = useLingui();
  return (intent, closes) =>
    closes === "long"
      ? t({ message: "Close long", context: "bot-order-side" })
      : closes === "short"
        ? t({ message: "Close short", context: "bot-order-side" })
        : intent.marketType === "spot"
          ? intent.side === "buy"
            ? t({ message: "Buy", context: "bot-order-side" })
            : t({ message: "Sell", context: "bot-order-side" })
          : intent.side === "buy"
            ? t({ message: "Long", context: "bot-order-side" })
            : t({ message: "Short", context: "bot-order-side" });
}

/** 「BTC 0.00367」：数量取报价（金额下单换算后的）或意图里的数量。 */
function sizeText(intent: HlOrderIntent, size: string | null): string {
  const base = intent.marketType === "spot" ? intent.label.split("/")[0] : intent.label;
  return size === null ? (base ?? intent.label) : `${withThousands(size)} ${base ?? intent.label}`;
}

/** 结算后的一句话（与回执行同一份）。 */
function useOutcomeText(): (intent: HlOrderIntent, outcome: OrderOutcome) => string {
  const { t, i18n } = useLingui();
  return (intent, outcome) => {
    switch (outcome.status) {
      case "filled": {
        const size = sizeText(intent, outcome.filledSize ?? null);
        return outcome.avgPx === null || outcome.avgPx === undefined
          ? i18n._(msg({ message: `Filled ${ph({ size })}` }))
          : i18n._(
              msg({
                message: `Filled ${ph({ size })} at ${ph({ price: withThousands(outcome.avgPx) })}`,
              }),
            );
      }
      case "resting":
        return t`Order placed and resting on the book`;
      case "declined":
        return t`Declined`;
      case "expired":
        return t`Expired. No order was placed.`;
      case "rejected":
        switch (outcome.failure) {
          case "insufficient_margin":
            return outcome.maxSize === undefined
              ? t`Not placed: not enough margin`
              : i18n._(
                  msg({
                    message: `Not placed: not enough margin. You can trade up to ${ph({ size: sizeText(intent, outcome.maxSize) })} right now.`,
                  }),
                );
          case "below_min_notional":
            return i18n._(
              msg({
                message: `Not placed: below the $${ph({ min: outcome.minNotionalUsd ?? "10" })} minimum order value`,
              }),
            );
          case "price_protection":
          case "price_moved":
            return t`Not placed: the price moved beyond price protection`;
          case "no_immediate_match":
            return t`Not filled: no liquidity within the protected price`;
          case "delegation_required":
          case "delegation_invalid":
            return t`Not placed: bot trading is off. Turn it on from your phone.`;
          case "builder_fee_not_approved":
            return t`Not placed: enable trading in Sigla first`;
          case "kill_switch":
            return t`Not placed: bot trading is stopped. Resume it from your phone.`;
          case "no_position":
            return t`Not closed: there’s no position to close`;
          case "daily_action_budget":
            return t`Not placed: the bot used today’s trading budget`;
          case "minute_action_limit":
            return t`Not placed: too many bot orders this minute. Try again shortly.`;
          case "daily_loss_limit":
            return t`Not placed: your 24-hour loss reached the daily loss limit`;
          case "daily_loss_unknown":
            return t`Not placed: couldn’t check your daily loss limit. Try again shortly.`;
          case "submission_unresolved":
          case "interrupted":
            return t`Sent, but the result is unconfirmed. Check your open orders before trying again.`;
          default:
            return t`Not placed`;
        }
    }
  };
}

const STATUS_ICON = {
  filled: CheckCircle2,
  resting: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<OrderApprovalStatus, "pending">, unknown>;

function OutcomeLine({ intent, outcome }: { intent: HlOrderIntent; outcome: OrderOutcome }) {
  const outcomeText = useOutcomeText();
  const StatusIcon = STATUS_ICON[outcome.status];
  const ok = outcome.status === "filled" || outcome.status === "resting";
  return (
    <>
      <StatusIcon
        className={ok ? "text-long size-3.5 shrink-0" : "text-muted-foreground size-3.5 shrink-0"}
        aria-hidden="true"
      />
      <span className="text-muted-foreground text-label leading-4">
        {outcomeText(intent, outcome)}
      </span>
    </>
  );
}

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="text-label flex items-baseline justify-between gap-3 leading-5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

/** 回执行：一张下单 / 平仓审批结算了（追加在结算那一刻的末条消息之后）。「Order · Long 0.00367 BTC」+ 结论。 */
export function BotOrderReceipt({ card }: { card: OrderReceiptCard }) {
  const { t } = useLingui();
  const sideLabel = useSideLabel();
  const { intent } = card;
  return (
    <div
      data-testid={`bot-approval-receipt-${card.approvalId}`}
      className="bg-fill-2 rounded-container flex max-w-[560px] flex-col gap-1 px-3 py-2"
    >
      <span className="text-label leading-4 break-words">
        <span className="font-medium">
          {card.closePercent !== null
            ? t({ message: "Close", context: "bot-order-receipt" })
            : t({ message: "Order", context: "bot-order-receipt" })}
        </span>
        {card.closePercent !== null
          ? ` · ${sideLabel(intent, card.closes)} ${intent.label} · ${card.closePercent}%`
          : ` · ${sideLabel(intent, card.closes)} ${sizeText(intent, intent.size)}${intent.size === null && intent.notionalUsd !== null ? ` · $${withThousands(intent.notionalUsd)}` : ""}`}
      </span>
      <span className="flex items-center gap-2">
        <OutcomeLine intent={intent} outcome={card.outcome} />
      </span>
    </div>
  );
}

export function BotOrderApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: OrderApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。卡上「读过第三方文本」另看 `card.readThirdPartyText`（上下文级，SIGLA-1834）。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const sideLabel = useSideLabel();
  const { intent, preview } = card;
  const buy = intent.side === "buy";
  const price =
    intent.orderType === "market"
      ? preview === null
        ? t`Market`
        : i18n._(
            msg({
              message: `Market · protected at ${ph({ price: withThousands(preview.price) })}`,
            }),
          )
      : withThousands(preview?.price ?? intent.limitPx ?? "");
  return (
    <section
      data-testid={`bot-order-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-body leading-5 font-medium">
        {card.closePercent !== null
          ? card.auto
            ? t`Closed within your auto-trading limits`
            : t`Close this position?`
          : card.auto
            ? t`Placed within your auto-trading limits`
            : t`Place this order?`}
      </span>
      {/* Routine 来源为何要你确认（SIGLA-1835）：只在待确认时说 */}
      {card.status === "pending" && card.confirmNotice !== null && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="order-routine-notice"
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
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "rounded-control text-label px-1.5 leading-5 font-medium",
            buy ? "bg-long/15 text-long" : "bg-short/15 text-short",
          )}
        >
          {sideLabel(intent, card.closes)}
        </span>
        <span className="text-body leading-5 font-medium" data-testid="order-market">
          {intent.label}
        </span>
        <span className="text-muted-foreground text-label leading-4">
          {intent.marketType === "perp" ? t`Perp` : t`Spot`}
          {intent.network === "testnet" ? ` · ${t`Testnet`}` : ""}
        </span>
      </div>
      <div className="flex flex-col">
        <Row
          label={t`Size`}
          value={sizeText(intent, preview?.size ?? intent.size)}
          testId="order-size"
        />
        {card.closePercent !== null && (
          <Row
            label={t`Share of position`}
            value={`${card.closePercent}%`}
            testId="order-close-share"
          />
        )}
        <Row label={t`Price`} value={price} testId="order-price" />
        {preview !== null && (
          <Row
            label={t`Est. value`}
            value={`$${withThousands(preview.notionalUsd)}`}
            testId="order-value"
          />
        )}
        {intent.orderType === "limit" && <Row label={t`Time in force`} value={intent.tif} />}
        {intent.reduceOnly && <Row label={t`Reduce only`} value={t`Yes`} />}
        {intent.tpTriggerPx !== null && (
          <Row
            label={t`Take profit`}
            value={withThousands(preview?.tpTriggerPx ?? intent.tpTriggerPx)}
          />
        )}
        {intent.slTriggerPx !== null && (
          <Row
            label={t`Stop loss`}
            value={withThousands(preview?.slTriggerPx ?? intent.slTriggerPx)}
          />
        )}
        {preview?.leverage !== null && preview?.leverage !== undefined && (
          <Row label={t`Leverage`} value={`${String(preview.leverage)}x`} />
        )}
      </div>
      {card.status === "pending" && card.auto ? (
        <span className="text-muted-foreground text-label leading-4" data-testid="order-status">
          {t`Placing… the result will appear here shortly.`}
        </span>
      ) : card.status === "pending" && card.deadline !== null ? (
        <>
          <span className="text-muted-foreground text-label leading-4">
            {i18n._(
              msg({
                message: `Re-priced when you confirm. Expires at ${ph({ time: formatClockTime(Date.parse(card.deadline), i18n.locale) })}.`,
              }),
            )}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {/* 资金写只认手机批准（ADR-0306 §7，SIG-186）：这里只能拒绝 */}
            <ConfirmOnPhoneNotice testId="order-confirm-on-phone" />
            <Button
              type="button"
              size="small"
              variant="ghost"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onClick={() => onAnswer(false)}
              data-testid="order-decline"
            >
              {t`Decline`}
            </Button>
          </div>
        </>
      ) : (
        card.outcome !== null && (
          <div className="flex items-center gap-2" data-testid="order-status">
            <OutcomeLine intent={intent} outcome={card.outcome} />
          </div>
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

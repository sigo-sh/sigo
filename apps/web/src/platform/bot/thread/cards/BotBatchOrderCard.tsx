// 批量下单表格确认卡 + 回执卡（SIGLA-2209，ADR-0260 §3 / docs/bot/computer.md §9.4）：`hl__place_orders` 一批一张卡，按服务端的意图 +
// 逐笔报价快照渲染（逐笔 + 合计 notional），整批批准 / 拒绝；回执逐笔（挂上 / 成交 / 被拒 + 原因 / 未知）。视觉照 canvas
// `web-bot-approval-cards`（scene=batch）：宽 = 表格，交易页侧栏窄列（368）= 每笔一块竖排——按卡片自身宽度（container query）切。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  BatchOrderApprovalCard,
  BatchOrderLegOutcome,
  BatchOrderReceiptCard,
  BatchOrderRow,
} from "@sigla/trade-execution";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { useConfirmNoticeText } from "./confirmNoticeCopy";
import { ConfirmOnPhoneNotice } from "./ConfirmOnPhoneNotice";
import { WebhookApprovalHeaderBlock } from "./WebhookApprovalHeader";

type View = BatchOrderApprovalCard | BatchOrderReceiptCard;
type Leg = BatchOrderRow["leg"];

/** 「25 HYPE」：数量取报价（金额下单换算后的）或意图里的数量，单位是读模型给的基础币。 */
function sizeText(row: Pick<BatchOrderRow, "baseCoin">, size: string | null): string {
  return size === null ? row.baseCoin : `${withThousands(size)} ${row.baseCoin}`;
}

const STATUS_TONE = {
  resting: "text-info",
  filled: "text-long",
  rejected: "text-short",
  unknown: "text-warning",
} as const satisfies Record<BatchOrderLegOutcome["status"], string>;

function useLegCopy() {
  const { t, i18n } = useLingui();
  const status = (outcome: BatchOrderLegOutcome) => {
    switch (outcome.status) {
      case "resting":
        return t({ message: "Resting", context: "bot-batch-order-status" });
      case "filled":
        return t({ message: "Filled", context: "bot-batch-order-status" });
      case "rejected":
        return t({ message: "Rejected", context: "bot-batch-order-status" });
      case "unknown":
        return t({ message: "Unknown", context: "bot-batch-order-status" });
    }
  };
  /** 状态下的一行说明：成交均价 / 被拒原因 / 未知时先查 Orders。 */
  const reason = (row: BatchOrderRow, outcome: BatchOrderLegOutcome) => {
    switch (outcome.status) {
      case "resting":
        return null;
      case "filled":
        return outcome.avgPx === null || outcome.avgPx === undefined
          ? null
          : i18n._(msg({ message: `Avg. price ${ph({ price: withThousands(outcome.avgPx) })}` }));
      case "unknown":
        return t`No reply for this one. Check Orders before trying again.`;
      case "rejected":
        switch (outcome.failure) {
          case "insufficient_margin":
            return outcome.maxSize === undefined
              ? t`Not placed: not enough margin`
              : i18n._(
                  msg({
                    message: `Not placed: not enough margin. You can trade up to ${ph({ size: sizeText(row, outcome.maxSize) })} right now.`,
                  }),
                );
          case "below_min_notional":
            return i18n._(
              msg({
                message: `Not placed: below the $${ph({ min: outcome.minNotionalUsd ?? "10" })} minimum order value`,
              }),
            );
          case "post_only_would_match":
            return t`Post-only order would have matched immediately.`;
          case "no_immediate_match":
            return t`Not filled: no liquidity within the protected price`;
          case "reduce_only_would_increase":
            return t`Reduce-only order would have increased the position.`;
          default:
            return t`Not placed`;
        }
    }
  };
  return { status, reason };
}

/** 整批没发的原因（与单笔下单卡同一份文案）。 */
function useBatchFailureText() {
  const { t } = useLingui();
  return (failure: View["failure"]) => {
    switch (failure) {
      case "price_protection":
      case "price_moved":
        return t`Not placed: the price moved beyond price protection`;
      case "delegation_required":
      case "delegation_invalid":
        return t`Not placed: bot trading is off. Turn it on from your phone.`;
      case "kill_switch":
        return t`Not placed: bot trading is stopped. Resume it from your phone.`;
      case "daily_action_budget":
        return t`Not placed: the bot used today’s trading budget`;
      case "minute_action_limit":
        return t`Not placed: too many bot orders this minute. Try again shortly.`;
      case "daily_loss_limit":
        return t`Not placed: your 24-hour loss reached the daily loss limit`;
      case "daily_loss_unknown":
        return t`Not placed: couldn’t check your daily loss limit. Try again shortly.`;
      case "interrupted":
      case "submission_unresolved":
        return t`Sent, but the result is unconfirmed. Check your open orders before trying again.`;
      default:
        return t`Not placed`;
    }
  };
}

function Title({ card }: { card: View & { auto?: boolean } }) {
  const { t, i18n } = useLingui();
  const count = card.rows.length;
  const title =
    card.tally !== null
      ? i18n._(msg({ message: `${ph({ count: card.tally.sent })} orders sent` }))
      : card.auto === true
        ? t`Placed within your auto-trading limits`
        : i18n._(msg({ message: `Place these ${ph({ count })} orders?` }));
  const meta =
    card.tally !== null
      ? [
          i18n._(msg({ message: `${ph({ placed: card.tally.placed })} went through` })),
          ...(card.tally.rejected > 0
            ? [i18n._(msg({ message: `${ph({ rejected: card.tally.rejected })} rejected` }))]
            : []),
          ...(card.tally.unknown > 0
            ? [i18n._(msg({ message: `${ph({ unknown: card.tally.unknown })} unknown` }))]
            : []),
        ].join(" · ")
      : `${card.intent.marketType === "perp" ? t`Perp` : t`Spot`}${card.intent.network === "testnet" ? ` · ${t`Testnet`}` : ""}`;
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-body flex-1 leading-5 font-medium">{title}</span>
      <span className="text-muted-foreground text-label leading-4" data-testid="batch-order-meta">
        {meta}
      </span>
    </span>
  );
}

function Status({ outcome }: { outcome: BatchOrderLegOutcome }) {
  const { status } = useLegCopy();
  return (
    <span
      className={cn("flex items-center gap-1.5 font-medium", STATUS_TONE[outcome.status])}
      data-status={outcome.status}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {status(outcome)}
    </span>
  );
}

function OrdersTable({ card }: { card: View }) {
  const { t } = useLingui();
  const { reason } = useLegCopy();
  const sideLabel = useSideLabel();
  const withResult = card.tally !== null;
  const cols = withResult
    ? "grid-cols-[52px_40px_1fr_52px_64px_36px_72px_1.4fr]"
    : "grid-cols-[60px_48px_1fr_60px_72px_44px_80px]";
  const heads = [
    { label: t`Coin`, right: false },
    { label: t`Side`, right: false },
    { label: t`Size`, right: true },
    { label: t`Type`, right: false },
    { label: t`Limit`, right: true },
    { label: t`TIF`, right: false },
    { label: t`Reduce only`, right: false },
    ...(withResult ? [{ label: t`Result`, right: false }] : []),
  ];
  return (
    // uikit 没有表格原语：照稿用 grid + ARIA table 角色手排（窄列另走 OrdersStack）
    <div role="table" aria-label={t`Orders`} className="text-label hidden flex-col @[560px]:flex">
      <div
        role="row"
        className={cn("border-border text-muted-foreground grid gap-3 border-b pb-1.5", cols)}
      >
        {heads.map((head) => (
          <span
            key={head.label}
            role="columnheader"
            className={head.right ? "text-right" : undefined}
          >
            {head.label}
          </span>
        ))}
      </div>
      {card.rows.map((row, index) => {
        const { leg, quote, outcome } = row;
        const why = outcome === null ? null : reason(row, outcome);
        return (
          <div
            key={index}
            role="row"
            data-testid={`batch-order-row-${index}`}
            className={cn("border-hair grid items-baseline gap-3 border-b py-2 tabular-nums", cols)}
          >
            <span role="cell" className="font-medium">
              {leg.label}
            </span>
            <span role="cell" className={leg.side === "buy" ? "text-long" : "text-short"}>
              {sideLabel(leg)}
            </span>
            <span role="cell" className="flex flex-col text-right">
              <span>{sizeText(row, quote?.size ?? leg.size)}</span>
              {quote !== null && (
                <span className="text-muted-foreground text-caption">
                  {`≈ $${withThousands(quote.notionalUsd)}`}
                </span>
              )}
            </span>
            <span role="cell">{leg.orderType === "limit" ? t`Limit` : t`Market`}</span>
            <span role="cell" className="text-right">
              {leg.orderType === "limit" ? withThousands(quote?.price ?? leg.limitPx ?? "") : "—"}
            </span>
            <span role="cell">{leg.tif.toUpperCase()}</span>
            <span role="cell">{leg.reduceOnly ? t`Yes` : "—"}</span>
            {withResult && (
              <span role="cell" className="flex flex-col">
                {outcome !== null && <Status outcome={outcome} />}
                {why !== null && <span className="text-muted-foreground text-caption">{why}</span>}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 窄列（交易页侧栏）：每笔一块竖排。 */
function OrdersStack({ card }: { card: View }) {
  const { t } = useLingui();
  const { reason } = useLegCopy();
  const sideLabel = useSideLabel();
  return (
    <div className="flex flex-col gap-1.5 @[560px]:hidden">
      {card.rows.map((row, index) => {
        const { leg, quote, outcome } = row;
        const why = outcome === null ? null : reason(row, outcome);
        const line = [
          sizeText(row, quote?.size ?? leg.size),
          quote === null ? null : `≈ $${withThousands(quote.notionalUsd)}`,
          leg.orderType === "limit"
            ? `${t`Limit`} ${withThousands(quote?.price ?? leg.limitPx ?? "")}`
            : null,
          leg.tif.toUpperCase(),
          leg.reduceOnly ? t`Reduce only` : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");
        return (
          <div
            key={index}
            data-testid={`batch-order-block-${index}`}
            className="bg-fill-3 rounded-control text-label flex flex-col gap-1 px-2.5 py-2 tabular-nums"
          >
            <span className="flex items-center gap-2">
              <span className={cn("font-medium", leg.side === "buy" ? "text-long" : "text-short")}>
                {sideLabel(leg)}
              </span>
              <span className="font-medium">{leg.label}</span>
              <span className="text-muted-foreground">
                {leg.orderType === "limit" ? t`Limit` : t`Market`}
              </span>
              <span className="flex-1" />
              {outcome !== null && <Status outcome={outcome} />}
            </span>
            <span className="text-muted-foreground">{line}</span>
            {why !== null && <span className="text-muted-foreground">{why}</span>}
          </div>
        );
      })}
    </div>
  );
}

function useSideLabel(): (leg: Leg) => string {
  const { t } = useLingui();
  return (leg) =>
    leg.side === "buy"
      ? t({ message: "Buy", context: "bot-order-side" })
      : t({ message: "Sell", context: "bot-order-side" });
}

/** 卡身：标题 + 表格 / 竖排 + 合计 + 「各笔独立成交」+ 整批没发的原因。确认卡与回执卡共用。 */
function BatchBody({
  card,
  children,
}: {
  card: View & { auto?: boolean };
  children?: React.ReactNode;
}) {
  const { t } = useLingui();
  const failureText = useBatchFailureText();
  return (
    <>
      <Title card={card} />
      {children}
      <OrdersTable card={card} />
      <OrdersStack card={card} />
      {card.totalNotionalUsd !== null && (
        <div className="text-label flex justify-between gap-3 pt-0.5">
          <span className="text-muted-foreground">{t`Total value`}</span>
          <span className="font-semibold tabular-nums" data-testid="batch-order-total">
            {`$${withThousands(card.totalNotionalUsd)}`}
          </span>
        </div>
      )}
      <span className="text-muted-foreground text-label leading-4">
        {t`Each order fills on its own, so some may go through while others don’t.`}
      </span>
      {card.status === "failed" && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="batch-order-status"
        >
          {failureText(card.failure)}
        </span>
      )}
      {card.status === "declined" && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="batch-order-status"
        >
          {t`Declined`}
        </span>
      )}
      {card.status === "expired" && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="batch-order-status"
        >
          {t`Expired. No order was placed.`}
        </span>
      )}
    </>
  );
}

/** 回执卡：一批结算了（追加在结算那一刻的末条消息之后），逐笔结论。 */
export function BotBatchOrderReceipt({ card }: { card: BatchOrderReceiptCard }) {
  return (
    <section
      data-testid={`bot-approval-receipt-${card.approvalId}`}
      className="border-border rounded-container @container flex max-w-[680px] flex-col gap-3 border p-4"
    >
      <BatchBody card={card} />
    </section>
  );
}

export function BotBatchOrderApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: BatchOrderApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const pending = card.status === "pending";
  return (
    <section
      data-testid={`bot-batch-order-${card.toolCallId}`}
      className="border-border rounded-container @container flex max-w-[680px] flex-col gap-3 border p-4"
    >
      <BatchBody card={card}>
        {pending && card.confirmNotice !== null && (
          <span className="text-muted-foreground text-label leading-4">
            {confirmNoticeText(card.confirmNotice)}
          </span>
        )}
        {card.webhook !== null && <WebhookApprovalHeaderBlock header={card.webhook} />}
        {pending && (
          <ApprovalSourceBlock
            executionTargets={card.executionTargets}
            readThirdPartyText={card.readThirdPartyText}
            taintSources={card.taintSources}
            skillsInContext={card.skillsInContext}
            untrustedDomains={untrustedDomains}
          />
        )}
      </BatchBody>
      {pending && card.auto && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="batch-order-status"
        >
          {t`Placing… the result will appear here shortly.`}
        </span>
      )}
      {pending && !card.auto && card.deadline !== null && (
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
            <ConfirmOnPhoneNotice testId="batch-order-confirm-on-phone" />
            <Button
              type="button"
              size="small"
              variant="ghost"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onClick={() => onAnswer(false)}
              data-testid="batch-order-reject"
            >
              {t`Reject all`}
            </Button>
          </div>
        </>
      )}
      {error !== null && (
        <span role="alert" className="text-destructive text-label leading-4">
          {error}
        </span>
      )}
    </section>
  );
}

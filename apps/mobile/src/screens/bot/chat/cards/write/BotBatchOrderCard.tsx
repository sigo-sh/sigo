// 批量下单确认卡 + 回执卡（SIGLA-2209，ADR-0260 §3 / docs/bot/computer.md §9.4）：`hl__place_orders` 一批一张卡，按服务端的意图 +
// 逐笔报价快照渲染（每笔一块竖排 + 合计 notional），整批批准 / 拒绝；回执逐笔（挂上 / 成交 / 被拒 + 原因 / 未知）。视觉照 canvas
// `mobile-bot-chat`（thread=computerApproval，approval = batch / receipts）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  BatchOrderApprovalCard,
  BatchOrderLegOutcome,
  BatchOrderReceiptCard,
  BatchOrderRow,
} from "@sigla/trade-execution";

import { Button, FieldError, toneClass, type TextTone } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

type CardView = BatchOrderApprovalCard | BatchOrderReceiptCard;
type Leg = BatchOrderRow["leg"];

/** 「25 HYPE」：数量取报价（金额下单换算后的）或意图里的数量，单位是读模型给的基础币。 */
function sizeText(row: Pick<BatchOrderRow, "baseCoin">, size: string | null): string {
  return size === null ? row.baseCoin : `${withThousands(size)} ${row.baseCoin}`;
}

/** 回执四态的语义色（文字走 `toneClass`，圆点底色成对）。 */
const STATUS_TONE = {
  resting: { tone: "info", dot: "bg-info" },
  filled: { tone: "long", dot: "bg-long" },
  rejected: { tone: "short", dot: "bg-short" },
  unknown: { tone: "warning", dot: "bg-warning" },
} as const satisfies Record<BatchOrderLegOutcome["status"], { tone: TextTone; dot: string }>;

const SIDE_TONE = { buy: "long", sell: "short" } as const satisfies Record<Leg["side"], TextTone>;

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
  return (failure: CardView["failure"]) => {
    switch (failure) {
      case "price_protection":
      case "price_moved":
        return t`Not placed: the price moved beyond price protection`;
      case "delegation_required":
      case "delegation_invalid":
        return t`Not placed: bot trading is off. Turn it on in Bot settings.`;
      case "kill_switch":
        return t`Not placed: bot trading is stopped. Resume it in Bot settings.`;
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

function OrderBlock({ row, testID }: { row: BatchOrderRow; testID: string }) {
  const { t } = useLingui();
  const { status, reason } = useLegCopy();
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
    // radius-exempt: 稿 `mobile-bot-chat` 批量卡逐笔块圆角 10
    <View testID={testID} className="gap-[3px] rounded-[10px] bg-fill-3 px-3 py-2.5">
      <View className="flex-row items-center gap-2">
        <Text className={`text-body font-semibold ${toneClass(SIDE_TONE[leg.side])}`}>
          {leg.side === "buy"
            ? t({ message: "Buy", context: "bot-order-side" })
            : t({ message: "Sell", context: "bot-order-side" })}
        </Text>
        <Text className="text-body font-semibold text-foreground">{leg.label}</Text>
        <Text className="text-caption text-text-3">
          {leg.orderType === "limit" ? t`Limit` : t`Market`}
        </Text>
        <View className="flex-1" />
        {outcome !== null && (
          <View testID={`${testID}-status`} className="flex-row items-center gap-1.5">
            <View className={`size-1.5 rounded-full ${STATUS_TONE[outcome.status].dot}`} />
            <Text
              className={`text-caption font-semibold ${toneClass(STATUS_TONE[outcome.status].tone)}`}
            >
              {status(outcome)}
            </Text>
          </View>
        )}
      </View>
      <Text testID={`${testID}-line`} className="text-caption text-muted-foreground tabular-nums">
        {line}
      </Text>
      {why !== null && (
        <Text testID={`${testID}-reason`} className="text-caption text-text-3">
          {why}
        </Text>
      )}
    </View>
  );
}

/** 卡身：标题 + 逐笔块 + 合计 + 「各笔独立成交」+ 整批没发的原因。确认卡与回执卡共用。 */
function BatchBody({
  card,
  testID,
  children,
}: {
  card: CardView & { auto?: boolean };
  testID: string;
  children?: React.ReactNode;
}) {
  const { t, i18n } = useLingui();
  const failureText = useBatchFailureText();
  const title =
    card.tally !== null
      ? i18n._(msg({ message: `${ph({ count: card.tally.sent })} orders sent` }))
      : card.auto === true
        ? t`Placed within your auto-trading limits`
        : i18n._(msg({ message: `Place these ${ph({ count: card.rows.length })} orders?` }));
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
    <>
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text testID={`${testID}-meta`} className="text-caption text-text-3">
          {meta}
        </Text>
      </View>
      {children}
      <View className="gap-[6px]">
        {card.rows.map((row, index) => (
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 批量意图的行序在审批里冻结，不重排不过滤；testID 也按序号
          <OrderBlock key={index} row={row} testID={`${testID}-order-${index}`} />
        ))}
      </View>
      {card.totalNotionalUsd !== null && (
        <View className="flex-row justify-between">
          <Text className="text-caption text-muted-foreground">{t`Total value`}</Text>
          <Text
            testID={`${testID}-total`}
            className="text-caption font-semibold text-foreground tabular-nums"
          >
            ${withThousands(card.totalNotionalUsd)}
          </Text>
        </View>
      )}
      <Text className="text-caption text-text-3">
        {t`Each order fills on its own, so some may go through while others don’t.`}
      </Text>
      {card.status === "failed" && (
        <Text testID={`${testID}-status`} className="text-caption text-muted-foreground">
          {failureText(card.failure)}
        </Text>
      )}
      {card.status === "declined" && (
        <Text testID={`${testID}-status`} className="text-caption text-muted-foreground">
          {t`Declined`}
        </Text>
      )}
      {card.status === "expired" && (
        <Text testID={`${testID}-status`} className="text-caption text-muted-foreground">
          {t`Expired. No order was placed.`}
        </Text>
      )}
    </>
  );
}

/** 回执卡：一批结算了（追加在结算那一刻的末条消息之后），逐笔结论。 */
export function BotBatchOrderReceipt({ card }: { card: BatchOrderReceiptCard }) {
  const testID = `bot-approval-receipt-${card.approvalId}`;
  return (
    // radius-exempt: chat 套件卡片圆角 22，稿 `mobile-bot-chat`
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <BatchBody card={card} testID={testID} />
    </View>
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
  const testID = `bot-batch-order-${card.toolCallId}`;
  const pending = card.status === "pending";
  return (
    // radius-exempt: chat 套件卡片圆角 22，稿 `mobile-bot-chat`
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <BatchBody card={card} testID={testID}>
        {pending && card.confirmNotice !== null && (
          <Text className="text-caption text-muted-foreground">
            {confirmNoticeText(card.confirmNotice)}
          </Text>
        )}
        {card.webhook !== null && (
          <WebhookApprovalHeaderBlock header={card.webhook} testID={testID} />
        )}
        {pending && (
          <ApprovalSourceBlock
            executionTargets={card.executionTargets}
            readThirdPartyText={card.readThirdPartyText}
            taintSources={card.taintSources}
            skillsInContext={card.skillsInContext}
            untrustedDomains={untrustedDomains}
            testID={testID}
          />
        )}
      </BatchBody>
      {pending && card.auto && (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Placing… the result will appear here shortly.`}
        </Text>
      )}
      {pending && !card.auto && card.deadline !== null && (
        <>
          <Text className="text-caption text-text-3">
            {i18n._(
              msg({
                message: `Re-priced when you confirm. Expires at ${ph({ time: formatClockTime(Date.parse(card.deadline), i18n.locale) })}.`,
              }),
            )}
          </Text>
          <View className="flex-row gap-[8px]">
            <Button
              testID={`${testID}-reject`}
              variant="secondary"
              size="regular"
              className="flex-1"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onPress={() => onAnswer(false)}
            >
              {t`Reject all`}
            </Button>
            <Button
              testID={`${testID}-approve`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve"}
              disabled={answering === "decline"}
              onPress={() => onAnswer(true)}
            >
              {i18n._(msg({ message: `Approve all ${ph({ count: card.rows.length })}` }))}
            </Button>
          </View>
        </>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

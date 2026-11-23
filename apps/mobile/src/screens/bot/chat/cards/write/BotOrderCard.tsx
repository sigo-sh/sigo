// 下单 / 平仓确认卡 + 回执行（SIGLA-1832 / 1836，ADR-0218 §3）：`hl__place_order` / `hl__close_position` 只建审批，卡按服务端的意图 + 报价快照渲染（不是模型复述），
// 确认后服务端现价重报、重跑闸再用委托 key 签名提交；回执经 WS 推进线程。数值照抄快照、只加千分位。版式沿用提议卡
//（稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm 两键）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  OrderApprovalCard,
  OrderApprovalStatus,
  OrderOutcome,
  OrderReceiptCard,
} from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Tag, type IconName } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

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

/** 「0.00367 BTC」：spot 只取 base。 */
function sizeText(intent: HlOrderIntent, size: string | null): string {
  const base =
    (intent.marketType === "spot" ? intent.label.split("/")[0] : intent.label) ?? intent.label;
  return size === null ? base : `${withThousands(size)} ${base}`;
}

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
            return t`Not placed: bot trading is off. Turn it on in Bot settings.`;
          case "builder_fee_not_approved":
            return t`Not placed: enable trading in Sigla first`;
          case "kill_switch":
            return t`Not placed: bot trading is stopped. Resume it in Bot settings.`;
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

const STATUS_ICON: Record<Exclude<OrderApprovalStatus, "pending">, IconName> = {
  filled: "checkmark-circle",
  resting: "checkmark-circle",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
};

function OutcomeLine({
  testID,
  intent,
  outcome,
}: {
  testID: string;
  intent: HlOrderIntent;
  outcome: OrderOutcome;
}) {
  const colors = useThemeColors();
  const outcomeText = useOutcomeText();
  const ok = outcome.status === "filled" || outcome.status === "resting";
  return (
    <View testID={testID} className="flex-row items-center gap-1.5">
      <Icon name={STATUS_ICON[outcome.status]} size={14} color={ok ? colors.long : colors.text3} />
      <Text className="flex-1 text-caption text-muted-foreground">
        {outcomeText(intent, outcome)}
      </Text>
    </View>
  );
}

function Row({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <Text className="text-caption text-text-3">{label}</Text>
      <Text testID={testID} className="text-caption text-foreground tabular-nums">
        {value}
      </Text>
    </View>
  );
}

/** 回执行：「Order · Long 0.00367 BTC」+ 结论。 */
export function BotOrderReceipt({ card }: { card: OrderReceiptCard }) {
  const { t } = useLingui();
  const sideLabel = useSideLabel();
  const { intent } = card;
  const testID = `bot-approval-receipt-${card.approvalId}`;
  const amount =
    intent.size === null && intent.notionalUsd !== null
      ? ` · $${withThousands(intent.notionalUsd)}`
      : "";
  return (
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">
          {card.closePercent !== null
            ? t({ message: "Close", context: "bot-order-receipt" })
            : t({ message: "Order", context: "bot-order-receipt" })}
        </Text>
        {card.closePercent !== null
          ? ` · ${sideLabel(intent, card.closes)} ${intent.label} · ${card.closePercent}%`
          : ` · ${sideLabel(intent, card.closes)} ${sizeText(intent, intent.size)}${amount}`}
      </Text>
      <OutcomeLine testID={`${testID}-status`} intent={intent} outcome={card.outcome} />
    </View>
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
  const testID = `bot-order-${card.toolCallId}`;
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
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <Text className="text-title font-bold text-foreground">
        {card.closePercent !== null
          ? card.auto
            ? t`Closed within your auto-trading limits`
            : t`Close this position?`
          : card.auto
            ? t`Placed within your auto-trading limits`
            : t`Place this order?`}
      </Text>
      {/* Routine 来源为何要你确认（SIGLA-1835）：只在待确认时说 */}
      {card.status === "pending" && card.confirmNotice !== null && (
        <Text testID={`${testID}-routine-notice`} className="text-caption text-muted-foreground">
          {confirmNoticeText(card.confirmNotice)}
        </Text>
      )}
      {card.webhook !== null && (
        <WebhookApprovalHeaderBlock header={card.webhook} testID={testID} />
      )}
      <ApprovalSourceBlock
        executionTargets={card.executionTargets}
        readThirdPartyText={card.readThirdPartyText}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={untrustedDomains}
        testID={testID}
      />
      <View className="flex-row items-center gap-2">
        <Tag tone={intent.side === "buy" ? "up" : "down"}>{sideLabel(intent, card.closes)}</Tag>
        <Text testID={`${testID}-market`} className="text-body font-semibold text-foreground">
          {intent.label}
        </Text>
        <Text className="text-caption text-text-3">
          {intent.marketType === "perp" ? t`Perp` : t`Spot`}
          {intent.network === "testnet" ? ` · ${t`Testnet`}` : ""}
        </Text>
      </View>
      <View className="gap-[4px]">
        <Row
          label={t`Size`}
          value={sizeText(intent, preview?.size ?? intent.size)}
          testID={`${testID}-size`}
        />
        {card.closePercent !== null && (
          <Row
            label={t`Share of position`}
            value={`${card.closePercent}%`}
            testID={`${testID}-close-share`}
          />
        )}
        <Row label={t`Price`} value={price} testID={`${testID}-price`} />
        {preview !== null && (
          <Row
            label={t`Est. value`}
            value={`$${withThousands(preview.notionalUsd)}`}
            testID={`${testID}-value`}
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
      </View>
      {card.status === "pending" && card.auto ? (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Placing… the result will appear here shortly.`}
        </Text>
      ) : card.status === "pending" && card.deadline !== null ? (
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
              testID={`${testID}-decline`}
              variant="secondary"
              size="regular"
              className="flex-1"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onPress={() => onAnswer(false)}
            >
              {t`Decline`}
            </Button>
            <Button
              testID={`${testID}-confirm`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve"}
              disabled={answering === "decline"}
              onPress={() => onAnswer(true)}
            >
              {card.closePercent !== null ? t`Confirm close` : t`Confirm order`}
            </Button>
          </View>
        </>
      ) : (
        card.outcome !== null && (
          <OutcomeLine testID={`${testID}-status`} intent={intent} outcome={card.outcome} />
        )
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

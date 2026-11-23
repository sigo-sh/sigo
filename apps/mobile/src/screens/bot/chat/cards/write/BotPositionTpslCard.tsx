// 仓位止盈止损确认卡 + 回执行（SIGLA-1837，ADR-0218 §3）：`hl__set_position_tpsl` 只建审批，卡按服务端的意图（tp / sl / trailing + 要替换的
// 旧单快照）+ 预览（wire 触发价 / 仓位数量）渲染，不是模型复述；结算后逐腿出结论（挂上 / 被拒）+ 旧单（换掉 / 保留）。版式沿用撤单卡
//（稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm 两键）。数值照抄、只加千分位。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  HlPositionTpslLegOutcome,
  PositionTpslApprovalCard,
  PositionTpslApprovalStatus,
  PositionTpslFailureCode,
  PositionTpslReceiptCard,
} from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, type IconName } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

type Intent = PositionTpslApprovalCard["intent"];

function useLegs(): (
  intent: Intent,
  preview: PositionTpslApprovalCard["preview"],
) => { slot: "tp" | "sl"; label: string; value: string }[] {
  const { t, i18n } = useLingui();
  return (intent, preview) => {
    const legs: { slot: "tp" | "sl"; label: string; value: string }[] = [];
    if (intent.tpTriggerPx !== null)
      legs.push({
        slot: "tp",
        label: t`Take profit`,
        value: `${t`trigger`} ${withThousands(preview?.tpTriggerPx ?? intent.tpTriggerPx)}`,
      });
    const sl = intent.sl;
    if (sl?.kind === "trigger")
      legs.push({
        slot: "sl",
        label: t`Stop loss`,
        value: `${t`trigger`} ${withThousands(preview?.slTriggerPx ?? sl.triggerPx)}`,
      });
    if (sl?.kind === "trailing") {
      const distance =
        sl.retracement.kind === "pct"
          ? i18n._(msg({ message: `${ph({ pct: sl.retracement.value })}% from the best price` }))
          : i18n._(
              msg({
                message: `${ph({ px: withThousands(sl.retracement.value) })} from the best price`,
              }),
            );
      const activation = preview?.activationPx ?? sl.activationPx;
      legs.push({
        slot: "sl",
        label: t`Trailing stop`,
        value:
          activation === null
            ? `${distance} · ${t`starts now`}`
            : `${distance} · ${i18n._(msg({ message: `starts at ${ph({ price: withThousands(activation) })}` }))}`,
      });
    }
    return legs;
  };
}

function useLegOutcomeText(): (leg: HlPositionTpslLegOutcome | undefined) => string | null {
  const { t } = useLingui();
  return (leg) => {
    switch (leg?.status) {
      case undefined:
        return null;
      case "placed":
        return t({ message: "Set", context: "bot-tpsl-leg" });
      case "rejected":
        return leg.hlMessage === null ? t`Rejected` : `${t`Rejected`}: ${leg.hlMessage}`;
      case "unknown":
        return t`Unconfirmed. Check your open orders.`;
    }
  };
}

function useFailureText(): (
  status: PositionTpslApprovalStatus,
  failure?: PositionTpslFailureCode,
) => string {
  const { t } = useLingui();
  return (status, failure) => {
    if (status === "declined") return t`Declined`;
    if (status === "expired") return t`Expired. Nothing was set.`;
    switch (failure) {
      case "price_moved":
        return t`Not set: the price moved. Ask again.`;
      case "no_position":
        return t`Not set: the position is closed.`;
      case "submission_unresolved":
      case "interrupted":
        return t`Sent, but the result is unconfirmed. Check your open orders before trying again.`;
      default:
        return t`Not set. Your existing TP/SL were kept.`;
    }
  };
}

const STATUS_ICON: Record<Exclude<PositionTpslApprovalStatus, "pending">, IconName> = {
  done: "checkmark-circle",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
};

/** 回执行：「TP/SL · ETH」+ 几腿挂上。 */
export function BotPositionTpslReceipt({ card }: { card: PositionTpslReceiptCard }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const failureText = useFailureText();
  const done = card.outcome.status === "done";
  const placed = card.outcome.legs.filter((leg) => leg.status === "placed").length;
  const testID = `bot-approval-receipt-${card.approvalId}`;
  return (
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">
          {t({ message: "TP/SL", context: "bot-tpsl-receipt" })}
        </Text>
        {" · "}
        {card.intent.label}
      </Text>
      <View testID={`${testID}-status`} className="flex-row items-center gap-1.5">
        <Icon
          name={STATUS_ICON[card.outcome.status]}
          size={14}
          color={done ? colors.long : colors.text3}
        />
        <Text className="flex-1 text-caption text-muted-foreground">
          {done
            ? i18n._(
                msg({
                  message: `${ph({ placed })} of ${ph({ total: card.outcome.legs.length })} set`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </Text>
      </View>
    </View>
  );
}

export function BotPositionTpslApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: PositionTpslApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const legsOf = useLegs();
  const legOutcomeText = useLegOutcomeText();
  const failureText = useFailureText();
  const { intent, preview } = card;
  const testID = `bot-tpsl-${card.toolCallId}`;
  const title = card.auto
    ? t`TP/SL set within your auto-trading limits`
    : card.positionSide === "long"
      ? i18n._(msg({ message: `Set TP/SL on your ${ph({ coin: intent.label })} long?` }))
      : i18n._(msg({ message: `Set TP/SL on your ${ph({ coin: intent.label })} short?` }));
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <Text className="text-title font-bold text-foreground">{title}</Text>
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
      <View className="gap-[8px]">
        {legsOf(intent, preview).map((leg) => {
          const outcome = legOutcomeText(card.outcome?.legs.find((item) => item.slot === leg.slot));
          return (
            <View key={leg.slot} testID={`${testID}-leg-${leg.slot}`} className="gap-[2px]">
              <View className="flex-row items-baseline justify-between gap-3">
                <Text className="text-caption font-semibold text-foreground">{leg.label}</Text>
                <Text className="flex-1 text-right text-caption text-foreground tabular-nums">
                  {leg.value}
                </Text>
              </View>
              {outcome !== null && (
                <Text
                  testID={`${testID}-leg-${leg.slot}-status`}
                  className="text-caption text-muted-foreground"
                >
                  {outcome}
                </Text>
              )}
            </View>
          );
        })}
      </View>
      {intent.replaces.length > 0 && (
        <View className="gap-[2px]">
          {intent.replaces.map((order) => {
            const result = card.outcome?.replaced.find((item) => item.oid === order.oid);
            return (
              <Text
                key={order.oid}
                testID={`${testID}-replaces-${String(order.oid)}`}
                className="text-caption text-muted-foreground"
              >
                {i18n._(msg({ message: `Replaces ${ph({ order: order.orderType })}` }))}
                {order.triggerPx === null ? "" : ` · ${withThousands(order.triggerPx)}`}
                {result?.status === "cancelled"
                  ? ` · ${t({ message: "Replaced", context: "bot-tpsl-replaced" })}`
                  : result?.status === "kept"
                    ? ` · ${t({ message: "Kept", context: "bot-tpsl-replaced" })}`
                    : ""}
              </Text>
            );
          })}
        </View>
      )}
      <Text className="text-caption text-text-3">
        {intent.network === "testnet" ? `${t`Testnet`} · ` : ""}
        {preview === null
          ? t`Whole position, reduce-only, fills at market when triggered.`
          : i18n._(
              msg({
                message: `Whole position (${ph({ size: withThousands(preview.positionSize) })}), reduce-only, fills at market when triggered. Mark ${ph({ mark: withThousands(preview.markPx) })}.`,
              }),
            )}
      </Text>
      {card.status === "pending" && card.auto ? (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Setting TP/SL… the result will appear here shortly.`}
        </Text>
      ) : card.status === "pending" && card.deadline !== null ? (
        <>
          <Text className="text-caption text-text-3">
            {i18n._(
              msg({
                message: `Expires at ${ph({ time: formatClockTime(Date.parse(card.deadline), i18n.locale) })}.`,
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
              {t`Confirm TP/SL`}
            </Button>
          </View>
        </>
      ) : (
        card.outcome !== null &&
        card.outcome.status !== "done" && (
          <Text testID={`${testID}-status`} className="text-caption text-muted-foreground">
            {failureText(card.outcome.status, card.outcome.failure)}
          </Text>
        )
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

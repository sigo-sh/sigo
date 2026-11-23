// 撤单确认卡 + 回执行（SIGLA-1836，ADR-0218 §3）：`hl__cancel_orders` 只建审批，卡按服务端的 oid / twapId 快照 + 预览行渲染
//（不是模型复述），确认后只撤快照里的单；结算后逐笔出结论（撤掉 / 撤前部分成交 / 已成交 / 已撤）。版式沿用下单卡
//（稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm 两键）。数值照抄、只加千分位。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  CancelApprovalCard,
  CancelApprovalStatus,
  CancelCardRow,
  CancelFailureCode,
  CancelReceiptCard,
} from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, type IconName } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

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

/** 「Long Limit 0.001 @ 90,000」/「Short Stop Market 0.1 · trigger 48,000」/「Short TWAP 0.01」。 */
function useRowText(): (row: CancelCardRow) => string {
  const { t } = useLingui();
  const sideLabel = useSideLabel();
  return (row) => {
    const detail = row.detail;
    if (detail === null)
      return row.kind === "twap" ? t`TWAP` : t({ message: "Order", context: "order-noun" });
    const type = detail.orderType ?? t`TWAP`;
    const price =
      detail.triggerPx !== null
        ? ` · ${t`trigger`} ${withThousands(detail.triggerPx)}`
        : detail.limitPx !== null && detail.kind === "order"
          ? ` @ ${withThousands(detail.limitPx)}`
          : "";
    return `${sideLabel(detail)} ${type} ${withThousands(detail.size)}${price}`;
  };
}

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

function useFailureText(): (status: CancelApprovalStatus, failure?: CancelFailureCode) => string {
  const { t } = useLingui();
  return (status, failure) => {
    if (status === "declined") return t`Declined`;
    if (status === "expired") return t`Expired. Nothing was cancelled.`;
    switch (failure) {
      case "delegation_required":
      case "delegation_invalid":
        return t`Not cancelled: bot trading is off. Turn it on in Bot settings.`;
      case "kill_switch":
        return t`Not cancelled: bot trading is stopped. Resume it in Bot settings.`;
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

const STATUS_ICON: Record<Exclude<CancelApprovalStatus, "pending">, IconName> = {
  done: "checkmark-circle",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
};

/** 回执行：「Cancel · 2 orders」+ 撤掉几笔。 */
export function BotCancelReceipt({ card }: { card: CancelReceiptCard }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const failureText = useFailureText();
  const done = card.outcome.status === "done";
  const testID = `bot-approval-receipt-${card.approvalId}`;
  return (
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">
          {t({ message: "Cancel", context: "bot-cancel-receipt" })}
        </Text>
        {" · "}
        <Plural value={card.total} one="# order" other="# orders" />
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
                  message: `${ph({ cancelled: card.cancelled })} of ${ph({ total: card.total })} cancelled`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </Text>
      </View>
    </View>
  );
}

function CancelTitle({ card }: { card: CancelApprovalCard }) {
  const { t } = useLingui();
  const count = card.rows.length;
  if (card.auto) return t`Cancelled within your auto-trading limits`;
  return card.intent.selection === "all" ? (
    <Plural value={count} one="Cancel all # open order?" other="Cancel all # open orders?" />
  ) : (
    <Plural value={count} one="Cancel # order?" other="Cancel # orders?" />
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
  const testID = `bot-cancel-${card.toolCallId}`;
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <Text className="text-title font-bold text-foreground">
        <CancelTitle card={card} />
      </Text>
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
        {card.rows.map((row) => {
          const result = targetText(row);
          return (
            <View
              key={`${row.kind}:${String(row.id)}`}
              testID={`${testID}-row-${String(row.id)}`}
              className="gap-[2px]"
            >
              <View className="flex-row items-baseline justify-between gap-3">
                <Text className="text-caption font-semibold text-foreground">
                  {row.label}
                  {row.detail?.reduceOnly === true ? ` · ${t`Reduce only`}` : ""}
                </Text>
                <Text className="flex-1 text-right text-caption text-foreground tabular-nums">
                  {rowText(row)}
                </Text>
              </View>
              {result !== null && (
                <Text
                  testID={`${testID}-row-${String(row.id)}-status`}
                  className="text-caption text-muted-foreground"
                >
                  {result}
                </Text>
              )}
            </View>
          );
        })}
      </View>
      <Text className="text-caption text-text-3">
        {card.intent.network === "testnet" ? `${t`Testnet`} · ` : ""}
        {t`Only these orders are cancelled; orders placed later stay open.`}
      </Text>
      {card.status === "pending" && card.auto ? (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Cancelling… the result will appear here shortly.`}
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
              {t`Confirm cancel`}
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

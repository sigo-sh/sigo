// 改单确认卡 + 回执行（SIGLA-1837，ADR-0218 §3）：`hl__modify_order` 只建审批，卡按服务端的原单快照 + 报价 wire 值逐笔渲染「原值 → 新值」
//（不是模型复述），整批一张卡、确认一次；结算后逐笔出结论（改成 / 改前已不在 / 被拒原单仍在 / 被拒且原单已被撤）。版式沿用撤单卡
//（稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm 两键）。数值照抄、只加千分位。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  ModifyApprovalCard,
  ModifyApprovalStatus,
  ModifyCardRow,
  ModifyChange,
  ModifyFailureCode,
  ModifyReceiptCard,
} from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, type IconName } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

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

const STATUS_ICON: Record<Exclude<ModifyApprovalStatus, "pending">, IconName> = {
  done: "checkmark-circle",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
};

/** 回执行：「Modify · 2 orders」+ 改成几笔。 */
export function BotModifyReceipt({ card }: { card: ModifyReceiptCard }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const failureText = useFailureText();
  const done = card.outcome.status === "done";
  const testID = `bot-approval-receipt-${card.approvalId}`;
  return (
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">
          {t({ message: "Modify", context: "bot-modify-receipt" })}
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
                  message: `${ph({ modified: card.modified })} of ${ph({ total: card.total })} modified`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </Text>
      </View>
    </View>
  );
}

function ModifyTitle({ card }: { card: ModifyApprovalCard }) {
  const { t } = useLingui();
  if (card.auto) return t`Modified within your auto-trading limits`;
  return <Plural value={card.rows.length} one="Modify # order?" other="Modify # orders?" />;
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
  const testID = `bot-modify-${card.toolCallId}`;
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <Text className="text-title font-bold text-foreground">
        <ModifyTitle card={card} />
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
      <View className="gap-[10px]">
        {card.rows.map((row) => {
          const result = outcomeText(row);
          return (
            <View key={row.oid} testID={`${testID}-row-${String(row.oid)}`} className="gap-[2px]">
              <Text className="text-caption font-semibold text-foreground">
                {row.label} · {sideLabel(row)} {row.target.orderType}
                {row.target.reduceOnly ? ` · ${t`Reduce only`}` : ""}
              </Text>
              {row.changes.map((change) => (
                <View key={change.field} className="flex-row items-baseline justify-between gap-3">
                  <Text className="text-caption text-muted-foreground">{changeLabel(change)}</Text>
                  <Text className="flex-1 text-right text-caption text-foreground tabular-nums">
                    {change.from === null ? "—" : withThousands(change.from)} →{" "}
                    {withThousands(change.to)}
                  </Text>
                </View>
              ))}
              {result !== null && (
                <Text
                  testID={`${testID}-row-${String(row.oid)}-status`}
                  className={
                    row.outcome?.status === "rejected_cancelled"
                      ? "text-caption text-short"
                      : "text-caption text-muted-foreground"
                  }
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
        {t`Hyperliquid replaces each order with a new one (new order ID).`}
      </Text>
      {card.status === "pending" && card.auto ? (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Modifying… the result will appear here shortly.`}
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
              {t`Confirm changes`}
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

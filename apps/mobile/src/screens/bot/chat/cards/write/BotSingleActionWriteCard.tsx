// TWAP / 逐仓保证金 / 杠杆确认卡 + 回执行（SIGLA-1838，ADR-0218 §3）：三个单 action 写共用一张卡、按 `kind` 分支出行；卡按服务端的意图 +
// 预览渲染（不是模型复述），数值照抄、只加千分位。版式沿用撤单 / 止盈止损卡（稿 `mobile-bot-chat` 的卡片档：圆角 22、Decline / Confirm
// 两键）；文案与 web 卡同一套源串。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  SingleActionWriteCard,
  SingleActionWriteOutcome,
  SingleActionWriteReceiptCard,
  SingleActionWriteStatus,
} from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, toneClass, type IconName } from "../../../../../ui";
import { ApprovalSourceBlock } from "../ApprovalSourceBlock";
import { useConfirmNoticeText } from "../confirmNoticeCopy";
import { WebhookApprovalHeaderBlock } from "../WebhookApprovalHeader";

type Kind = SingleActionWriteCard["kind"];

/** 卡头：问句（待确认）/ 陈述（闸内自动档已执行）。 */
function useTitle(): (card: SingleActionWriteCard) => string {
  const { t, i18n } = useLingui();
  return (card) => {
    switch (card.kind) {
      case "twap": {
        if (card.auto) return t`TWAP started within your auto-trading limits`;
        const size = withThousands(card.preview?.size ?? card.intent.size ?? "");
        const market = card.intent.label;
        return card.intent.side === "buy"
          ? i18n._(msg({ message: `Start a TWAP to buy ${ph({ size })} ${ph({ market })}?` }))
          : i18n._(msg({ message: `Start a TWAP to sell ${ph({ size })} ${ph({ market })}?` }));
      }
      case "isolated_margin": {
        if (card.auto) return t`Margin adjusted within your auto-trading limits`;
        const amount = card.preview?.amountUsd ?? card.intent.amountUsd ?? "";
        const coin = card.intent.label;
        return amount.startsWith("-")
          ? i18n._(
              msg({
                message: `Remove $${ph({ amount: withThousands(amount.slice(1)) })} from your ${ph({ coin })} isolated margin?`,
              }),
            )
          : i18n._(
              msg({
                message: `Add $${ph({ amount: withThousands(amount) })} to your ${ph({ coin })} isolated margin?`,
              }),
            );
      }
      case "leverage": {
        if (card.auto) return t`Leverage changed within your auto-trading limits`;
        const coin = card.intent.label;
        const leverage = card.intent.leverage;
        return card.intent.marginMode === "cross"
          ? i18n._(msg({ message: `Set ${ph({ coin })} to ${ph({ leverage })}x cross?` }))
          : i18n._(msg({ message: `Set ${ph({ coin })} to ${ph({ leverage })}x isolated?` }));
      }
    }
  };
}

/** 卡身：「标签 · 值」行。 */
function useRows(): (
  card: SingleActionWriteCard,
) => { key: string; label: string; value: string }[] {
  const { t, i18n } = useLingui();
  const mode = (value: "cross" | "isolated") => (value === "cross" ? t`Cross` : t`Isolated`);
  return (card) => {
    switch (card.kind) {
      case "twap": {
        const { preview, intent } = card;
        const rows = [
          {
            key: "total",
            label: t({ message: "Total", context: "bot-twap" }),
            value:
              preview === null
                ? `$${withThousands(intent.notionalUsd ?? "")}`
                : `${withThousands(preview.size)} · ≈ $${withThousands(preview.notionalUsd)}`,
          },
          {
            key: "time",
            label: t`Running time`,
            value: i18n._(msg({ message: `${ph({ minutes: intent.minutes })} min` })),
          },
        ];
        if (preview !== null)
          rows.push({
            key: "suborders",
            label: t`Suborders`,
            value: i18n._(
              msg({
                message: `~${ph({ count: preview.suborders })} × ${ph({ size: withThousands(preview.suborderSize) })}`,
              }),
            ),
          });
        const options = [
          ...(intent.randomize ? [t`Randomize`] : []),
          ...(intent.reduceOnly ? [t`Reduce only`] : []),
        ];
        if (options.length > 0)
          rows.push({ key: "options", label: t`Options`, value: options.join(" · ") });
        return rows;
      }
      case "isolated_margin": {
        const { preview } = card;
        if (preview === null) return [];
        return [
          {
            key: "margin",
            label: t({ message: "Margin", context: "bot-margin" }),
            value: `$${withThousands(preview.marginUsd)} → $${withThousands(preview.newMarginUsd)}`,
          },
          {
            key: "liq",
            label: t`Liq. price`,
            value: `${preview.liquidationPx === null ? "—" : withThousands(preview.liquidationPx)} → ${preview.newLiquidationPx === null ? "—" : withThousands(preview.newLiquidationPx)}${preview.newLiquidationDistancePct === null ? "" : ` (${preview.newLiquidationDistancePct}%)`}`,
          },
          {
            key: "leverage",
            label: t`Effective leverage`,
            value: `${preview.effectiveLeverage}x → ${preview.newEffectiveLeverage}x`,
          },
        ];
      }
      case "leverage": {
        const { preview, intent } = card;
        const rows = [
          {
            key: "new",
            label: t({ message: "New", context: "bot-leverage" }),
            value: `${String(intent.leverage)}x · ${mode(intent.marginMode)}`,
          },
        ];
        if (preview !== null)
          rows.push(
            {
              key: "current",
              label: t({ message: "Current", context: "bot-leverage" }),
              value: `${String(preview.currentLeverage)}x · ${mode(preview.currentMarginMode)}`,
            },
            {
              key: "max",
              label: t({ message: "Max", context: "bot-leverage" }),
              value: `${String(preview.maxLeverage)}x`,
            },
          );
        return rows;
      }
    }
  };
}

/** 卡脚注：执行口径（TWAP 怎么跑 / 杠杆影响手动单）。 */
function useFootnote(): (card: SingleActionWriteCard) => string | null {
  const { t } = useLingui();
  return (card) => {
    switch (card.kind) {
      case "twap":
        return t`Market suborders every 30 seconds, up to 3% slippage each. It keeps running until done or cancelled, even if you stop bot trading.`;
      case "isolated_margin":
        return null;
      case "leverage":
        return t`Also applies to your own orders in this coin.`;
    }
  };
}

function useOutcomeText(): (kind: Kind, outcome: SingleActionWriteOutcome) => string {
  const { t, i18n } = useLingui();
  return (kind, outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was done.`;
    if (outcome.status === "done")
      switch (kind) {
        case "twap":
          return outcome.twapId === null
            ? t`TWAP running`
            : i18n._(msg({ message: `TWAP running · #${ph({ id: outcome.twapId })}` }));
        case "isolated_margin":
          return outcome.marginUsd === null
            ? t({ message: "Done", context: "bot-margin" })
            : i18n._(
                msg({
                  message: `Done · margin $${ph({ margin: withThousands(outcome.marginUsd) })}`,
                }),
              );
        case "leverage":
          return outcome.leverage === null
            ? t({ message: "Done", context: "bot-leverage" })
            : i18n._(msg({ message: `Done · ${ph({ leverage: outcome.leverage })}x` }));
      }
    switch (outcome.failure) {
      case "below_min_notional":
        return t`Not started: a TWAP must be at least $100.`;
      case "insufficient_balance":
        return t`Not started: not enough spot balance.`;
      case "insufficient_margin":
        return kind === "leverage"
          ? t`Not changed: add margin to the position first.`
          : t`Not changed: the position needs to keep more margin.`;
      case "margin_mode_locked":
        return t`Not changed: the margin mode can't change while a position is open.`;
      case "no_position":
        return t`Not changed: the position is closed.`;
      case "submission_unresolved":
      case "interrupted":
        return t`Sent, but the result is unconfirmed. Check your account before trying again.`;
      default:
        return t`Not done.`;
    }
  };
}

const STATUS_ICON: Record<Exclude<SingleActionWriteStatus, "pending">, IconName> = {
  done: "checkmark-circle",
  rejected: "alert-circle-outline",
  declined: "close-circle-outline",
  expired: "time-outline",
};

function useKindLabel(): (kind: Kind) => string {
  const { t } = useLingui();
  return (kind) => {
    switch (kind) {
      case "twap":
        return t({ message: "TWAP", context: "bot-receipt" });
      case "isolated_margin":
        return t({ message: "Isolated margin", context: "bot-receipt" });
      case "leverage":
        return t({ message: "Leverage", context: "bot-receipt" });
    }
  };
}

/** 回执行：「TWAP · ETH」+ 一句结论。 */
export function BotSingleActionWriteReceipt({ card }: { card: SingleActionWriteReceiptCard }) {
  const colors = useThemeColors();
  const outcomeText = useOutcomeText();
  const kindLabel = useKindLabel();
  const done = card.outcome.status === "done";
  const testID = `bot-approval-receipt-${card.approvalId}`;
  return (
    <View testID={testID} className="gap-1 rounded-md bg-fill-3 px-2.5 py-2">
      <Text className="text-caption text-foreground">
        <Text className="font-semibold">{kindLabel(card.kind)}</Text>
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
          {outcomeText(card.kind, card.outcome)}
        </Text>
      </View>
    </View>
  );
}

export function BotSingleActionWriteApprovalCard({
  card,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  card: SingleActionWriteCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (approved: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const confirmNoticeText = useConfirmNoticeText();
  const title = useTitle()(card);
  const rows = useRows()(card);
  const footnote = useFootnote()(card);
  const outcomeText = useOutcomeText();
  const testID = `bot-single-write-${card.toolCallId}`;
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
      {rows.length > 0 && (
        <View className="gap-[8px]">
          {rows.map((row) => (
            <View
              key={row.key}
              testID={`${testID}-row-${row.key}`}
              className="flex-row items-baseline justify-between gap-3"
            >
              <Text className="text-caption font-semibold text-foreground">{row.label}</Text>
              <Text className="flex-1 text-right text-caption text-foreground tabular-nums">
                {row.value}
              </Text>
            </View>
          ))}
        </View>
      )}
      {(card.intent.network === "testnet" || footnote !== null) && (
        <Text className="text-caption text-text-3">
          {[card.intent.network === "testnet" ? t`Testnet` : null, footnote]
            .filter((part) => part !== null)
            .join(" · ")}
        </Text>
      )}
      {card.status === "pending" && card.auto ? (
        <Text testID={`${testID}-status`} className="text-caption text-text-3">
          {t`Sending… the result will appear here shortly.`}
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
              {t({ message: "Confirm", context: "bot-single-write" })}
            </Button>
          </View>
        </>
      ) : (
        card.outcome !== null && (
          <Text
            testID={`${testID}-status`}
            className={`text-caption ${toneClass(card.outcome.status === "done" ? "long" : "neutral")}`}
          >
            {outcomeText(card.kind, card.outcome)}
          </Text>
        )
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}

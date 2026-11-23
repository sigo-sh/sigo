// 仓位止盈止损确认卡 + 回执行（SIGLA-1837，ADR-0218 §3）：`hl__set_position_tpsl` 只建审批，卡按服务端的意图（tp / sl / trailing + 要替换的
// 旧单快照）+ 预览（wire 触发价 / 仓位数量）渲染，不是模型复述；结算后逐腿出结论（挂上 / 被拒）+ 旧单（换掉 / 保留）。数值照抄、只加千分位。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, CheckCircle2, Clock, XCircle } from "lucide-react";

import { formatClockTime, withThousands } from "@sigla/shared-kernel";
import type {
  HlPositionTpslLegOutcome,
  PositionTpslApprovalCard,
  PositionTpslApprovalStatus,
  PositionTpslFailureCode,
  PositionTpslReceiptCard,
} from "@sigla/trade-execution";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { useConfirmNoticeText } from "./confirmNoticeCopy";
import { ConfirmOnPhoneNotice } from "./ConfirmOnPhoneNotice";
import { WebhookApprovalHeaderBlock } from "./WebhookApprovalHeader";

type Intent = PositionTpslApprovalCard["intent"];

/** 卡上的腿：止盈 / 止损（固定）/ 追踪止损，各一行「标签 · 值」。 */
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

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<PositionTpslApprovalStatus, "pending">, unknown>;

/** 回执行：「TP/SL · ETH」+ 几腿挂上。 */
export function BotPositionTpslReceipt({ card }: { card: PositionTpslReceiptCard }) {
  const { t, i18n } = useLingui();
  const failureText = useFailureText();
  const StatusIcon = STATUS_ICON[card.outcome.status];
  const done = card.outcome.status === "done";
  const placed = card.outcome.legs.filter((leg) => leg.status === "placed").length;
  return (
    <div
      data-testid={`bot-approval-receipt-${card.approvalId}`}
      className="bg-fill-2 rounded-container flex max-w-[560px] flex-col gap-1 px-3 py-2"
    >
      <span className="text-label leading-4 break-words">
        <span className="font-medium">{t({ message: "TP/SL", context: "bot-tpsl-receipt" })}</span>
        {" · "}
        {card.intent.label}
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
                  message: `${ph({ placed })} of ${ph({ total: card.outcome.legs.length })} set`,
                }),
              )
            : failureText(card.outcome.status, card.outcome.failure)}
        </span>
      </span>
    </div>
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
  const legs = legsOf(intent, preview);
  const title = card.auto
    ? t`TP/SL set within your auto-trading limits`
    : card.positionSide === "long"
      ? i18n._(msg({ message: `Set TP/SL on your ${ph({ coin: intent.label })} long?` }))
      : i18n._(msg({ message: `Set TP/SL on your ${ph({ coin: intent.label })} short?` }));
  return (
    <section
      data-testid={`bot-tpsl-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-body leading-5 font-medium">{title}</span>
      {card.status === "pending" && card.confirmNotice !== null && (
        <span
          className="text-muted-foreground text-label leading-4"
          data-testid="tpsl-routine-notice"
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
        {legs.map((leg) => {
          const outcome = legOutcomeText(card.outcome?.legs.find((item) => item.slot === leg.slot));
          return (
            <li
              key={leg.slot}
              data-testid={`tpsl-leg-${leg.slot}`}
              className="text-label flex flex-col leading-5"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{leg.label}</span>
                <span className="text-right tabular-nums">{leg.value}</span>
              </span>
              {outcome !== null && (
                <span className="text-muted-foreground" data-testid={`tpsl-leg-${leg.slot}-status`}>
                  {outcome}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {intent.replaces.length > 0 && (
        <ul className="text-muted-foreground text-label flex flex-col gap-0.5 leading-4">
          {intent.replaces.map((order) => {
            const result = card.outcome?.replaced.find((item) => item.oid === order.oid);
            return (
              <li key={order.oid} data-testid={`tpsl-replaces-${String(order.oid)}`}>
                {i18n._(msg({ message: `Replaces ${ph({ order: order.orderType })}` }))}
                {order.triggerPx === null ? "" : ` · ${withThousands(order.triggerPx)}`}
                {result?.status === "cancelled"
                  ? ` · ${t({ message: "Replaced", context: "bot-tpsl-replaced" })}`
                  : result?.status === "kept"
                    ? ` · ${t({ message: "Kept", context: "bot-tpsl-replaced" })}`
                    : ""}
              </li>
            );
          })}
        </ul>
      )}
      <span className="text-muted-foreground text-label leading-4">
        {intent.network === "testnet" ? `${t`Testnet`} · ` : ""}
        {preview === null
          ? t`Whole position, reduce-only, fills at market when triggered.`
          : i18n._(
              msg({
                message: `Whole position (${ph({ size: withThousands(preview.positionSize) })}), reduce-only, fills at market when triggered. Mark ${ph({ mark: withThousands(preview.markPx) })}.`,
              }),
            )}
      </span>
      {card.status === "pending" && card.auto ? (
        <span className="text-muted-foreground text-label leading-4" data-testid="tpsl-status">
          {t`Setting TP/SL… the result will appear here shortly.`}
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
            <ConfirmOnPhoneNotice testId="tpsl-confirm-on-phone" />
            <Button
              type="button"
              size="small"
              variant="ghost"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onClick={() => onAnswer(false)}
              data-testid="tpsl-decline"
            >
              {t`Decline`}
            </Button>
          </div>
        </>
      ) : (
        card.outcome !== null &&
        card.outcome.status !== "done" && (
          <span className="text-muted-foreground text-label leading-4" data-testid="tpsl-status">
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

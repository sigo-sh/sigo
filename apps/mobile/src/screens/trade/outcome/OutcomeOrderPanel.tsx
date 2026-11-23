// Outcome 全屏下单页（SIGLA-2168）—— 从详情页 Buy Yes / Buy No 进入的独立路由。
//
// 判官 = 钉住的两张 canvas 稿 `mobile-outcome-trade.dc.html` / `...-sheet-mode.dc.html`：
// 顶栏（交易模式 / 市场与结果 / 关闭）+ `Buy Yes | Buy No` + 巨大金额 + 「若该结果胜出你将收到 $X」+
// 概率 / 盘口 chip + 快捷金额（+$10 / +$25 / +$50 / Max）+ 自定义数字键盘 + 均价 · 份额 / 可用余额 +
// 长按确认。左上的交易模式 sheet 在 Market / Limit 间切换；Limit 额外露价格输入。
//
// 业务全部来自内核 `OutcomeOrderTicketRuntime`（与 Pro 交易面同一份草稿 / 裁决 / 写动作 / 回执）：
// 键盘只写字符串草稿，金额 / 份额 / 派付的金融算术由内核按 BigNumber 完成，壳不另算。
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useStore } from "zustand";

import {
  useOutcomeOrderTicketSelection,
  useOutcomePlaceOrderAction,
  type ActiveOutcomeMarket,
  type OutcomeOrderTicketSubmitOutcome,
  type OutcomeOrderType,
} from "@sigla/outcome";
import {
  addOutcomeAmountQuote,
  appendOutcomeAmountKey,
  formatOutcomeCents,
  maxOutcomeAmount,
  outcomeAmountMaxDecimals,
  outcomeSideLabels,
  outcomeSideTradeTargets,
  projectOutcomeDetailCard,
  type OutcomeAmountKey,
} from "@sigla/outcome/shell";
import { formatCapacityQuote, formatOfficialQuote, safeBN } from "@sigla/shared-kernel";
import { useHideBalances, useHoldToConfirm } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { outcomeChanceText } from "../../../platform/format/outcome";
import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Chip, ChoiceSheet, HoldButton, Icon, Row, Sheet, useSheet } from "../../../ui";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";
import { useWriteReceiptPresenter } from "../useWriteReceiptPresenter";
import { WriteResultRow } from "../WriteResultRow";
import { WriteVerifyNotice } from "../WriteVerifyNotice";
import { OutcomeBrowseIcon } from "./browse/OutcomeBrowseIcon";
import { OutcomeAmountKeyboard } from "./OutcomeAmountKeyboard";
import {
  OutcomeLimitPriceField,
  OutcomeOrderChromeButton,
  OutcomeSideSwitch,
} from "./OutcomeOrderControls";
import {
  outcomeBlockerLabel,
  outcomeIssueText,
  outcomeOrderFeedbackMessage,
} from "./outcomeOrderText";

const QUICK_AMOUNTS = ["10", "25", "50"] as const;

export function OutcomeOrderPanel({ market }: { readonly market: ActiveOutcomeMarket }) {
  const tradeTarget = useTradeTargetSelection();
  const { i18n, t } = useLingui();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  // 关闭：从详情页进来就有历史（modal 滑走）；深链直开时兜底回交易 tab，不留死胡同。
  const closeScreen = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/trade");
  };
  const hideBalances = useHideBalances();
  const demand = useScreenDemand();
  const ticket = useOutcomeOrderTicketContext();
  const om = market.outcomeMarket;
  const {
    side,
    outcomeSide,
    orderType,
    orderBasis,
    valueInput,
    sizeInput,
    price,
    mid,
    availableQuote,
    availableShares,
    verdict,
    isSubmitting,
  } = useOutcomeOrderTicketSelection(ticket, ({ fields, buy, isSubmitting: submitting }) => ({
    side: fields.side,
    outcomeSide: fields.outcomeSide,
    orderType: fields.orderType,
    orderBasis: fields.orderBasis,
    valueInput: fields.valueInput,
    sizeInput: fields.sizeInput,
    price: fields.price,
    mid: fields.mid,
    availableQuote: fields.availableQuote,
    availableShares: fields.availableShares,
    verdict: buy,
    isSubmitting: submitting,
  }));

  // 本页是「买入」入口：草稿若停在卖侧（Pro 面留下的），进入时归一到买。
  // 订单类型只在草稿为空时补默认 Market（稿的默认档）；用户 / seed 已有的限价草稿原样保留。
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    if (side !== "buy") ticket.dispatch({ type: "chooseSide", side: "buy" });
    const draftStarted = valueInput !== "" || sizeInput !== "" || price !== "";
    if (orderType !== "market" && !draftStarted) {
      ticket.dispatch({ type: "switchOrderType", orderType: "market" });
    }
  }, [side, orderType, valueInput, sizeInput, price, ticket]);

  const amountDraft = orderBasis === "value" ? valueInput : sizeInput;
  const maxDecimals = outcomeAmountMaxDecimals({ basis: orderBasis, szDecimals: om.szDecimals });
  const [inputNotice, setInputNotice] = useState<string | null>(null);
  // 交易模式选择要等票据恢复 live / 用当前 runtime 再落：sheet 盖住屏时旧 runtime 可能已离场，闭包里
  // 的 `ticket` 会变成非编辑器持有者，dispatch 被固定答复吞掉。挂起意图住 ref，nonce 触发一次补发。
  const pendingOrderType = useRef<OutcomeOrderType | null>(null);
  const [orderTypeNonce, setOrderTypeNonce] = useState(0);
  useEffect(() => {
    const pending = pendingOrderType.current;
    if (pending === null) return;
    if (ticket.dispatch({ type: "switchOrderType", orderType: pending })) {
      pendingOrderType.current = null;
    }
  }, [orderTypeNonce, demand.display, ticket]);

  const targets = outcomeSideTradeTargets(market.browseMarket);
  const slotTargets = targets.filter((target) => target.slot.outcomeId === market.slot.outcomeId);
  const yesTarget = slotTargets.find((target) => target.side.side === "yes");
  const noTarget = slotTargets.find((target) => target.side.side === "no");
  const yesLabel = yesTarget?.side.label ?? t`Yes`;
  const noLabel = noTarget?.side.label ?? t`No`;
  const sideLabels = outcomeSideLabels(market.slot.sides);
  const sideLabel = sideLabels[outcomeSide] ?? (outcomeSide === "yes" ? yesLabel : noLabel);
  const selectedTarget = slotTargets.find((target) => target.side.side === outcomeSide);
  const chanceText = outcomeChanceText(selectedTarget?.chance);
  const headerOutcomeName = market.browseMarket.slots.length > 1 ? market.slot.name : sideLabel;
  const winnerLabel = market.browseMarket.slots.length > 1 ? market.slot.name : sideLabel;

  const payout = verdict.footer.payoutIfWin;
  const payoutPrefix = om.quoteToken === "USDC" ? "$" : `${om.quoteToken} `;
  const payoutText =
    payout.kind === "value" ? `${payoutPrefix}${formatOfficialQuote(payout.value)}` : "—";
  const executionPrice = orderType === "limit" ? (price === "" ? undefined : price) : mid;
  const priceSharesText =
    executionPrice === undefined
      ? "—"
      : `${formatOutcomeCents(executionPrice, 1)} · ${
          verdict.footer.effectiveSize === null
            ? "—"
            : om.formatSizeForDisplay(verdict.footer.effectiveSize)
        }`;
  const available = maskBalance(
    `${formatCapacityQuote(availableQuote)} ${om.quoteToken}`,
    hideBalances,
  );
  // 市价买的余额上限内核刻意不预检（成交价不定，交 HL 兜底），UI 这里按草稿金额先挡一道。
  const amountValue = safeBN(amountDraft === "" ? "0" : amountDraft);
  const exceedsAvailable =
    orderBasis === "value" && amountValue.isFinite() && amountValue.gt(availableQuote);

  const placeOrder = useOutcomePlaceOrderAction({ ticket, side: "buy" });
  const submission = useWriteReceiptPresenter({ surface: "inline" });
  const visibleSubmission = useStore(ticket.runtime.visibleSubmission);
  const names = {
    sideLabel,
    slotName: market.browseMarket.slots.length > 1 ? market.slot.name : "",
  };
  const resultNotice =
    visibleSubmission === null
      ? null
      : {
          severity: visibleSubmission.receipt.tone,
          message: outcomeOrderFeedbackMessage(visibleSubmission.receipt, names, i18n),
        };
  const presentOutcome = (outcome: OutcomeOrderTicketSubmitOutcome): void => {
    if (outcome.status === "withheld") return;
    submission.present(outcome, outcomeOrderFeedbackMessage(outcome, names, i18n));
  };
  const isRecovering = useStore(ticket.runtime.recoveryStatus, (state) => state.isPending);
  const gate = placeOrder.reason?.kind === "gate" ? placeOrder.reason.gate : null;
  const isGateCta = gate === "NotReady" || gate === "NeedsEnableTrading";
  const showVerify = placeOrder.unresolved.isUnresolved && !submission.verifyDismissed;

  function submit(): void {
    submission.clear();
    void placeOrder.run().then((outcome) => {
      if (outcome.ran) {
        presentOutcome(outcome.result);
        return;
      }
      submission.presentBlocked(outcome.reason, placeOrder.unresolved);
    });
  }

  const canHold = verdict.canSubmit && !isSubmitting && !exceedsAvailable;
  const hold = useHoldToConfirm({ onConfirm: submit, disabled: !canHold });

  const reasonLabel =
    verdict.reason === null
      ? null
      : outcomeBlockerLabel(
          verdict.reason.code,
          { side: "buy", minNotional: om.minNotional },
          i18n,
        );
  // 空 / 超余额 / 非法价：按钮不可长按，用一句话说明「差什么」。
  const blockedText =
    canHold || isSubmitting
      ? null
      : amountDraft === ""
        ? t`Enter an amount`
        : exceedsAvailable
          ? i18n._(msg`Insufficient balance`)
          : (reasonLabel ?? t`Check the amount and price`);

  const priceIssue = verdict.feedback.get("price");
  const priceFeedback =
    priceIssue === undefined
      ? null
      : outcomeIssueText(
          priceIssue.code,
          { side: "buy", minNotional: om.minNotional, quoteToken: om.quoteToken },
          i18n,
        );

  const applyKey = (key: OutcomeAmountKey): void => {
    const next = appendOutcomeAmountKey(amountDraft, key, {
      basis: orderBasis,
      szDecimals: om.szDecimals,
    });
    if (next === null) {
      setInputNotice(
        i18n._(
          msg({
            message: `Amount supports at most ${ph({ decimals: String(maxDecimals) })} decimal places`,
          }),
        ),
      );
      return;
    }
    setInputNotice(null);
    ticket.dispatch({ type: "enterSize", value: next });
  };

  const quickPrice = orderType === "limit" ? price : mid;
  const applyQuickAmount = (quote: string): void => {
    const next = addOutcomeAmountQuote(amountDraft, safeBN(quote), {
      basis: orderBasis,
      szDecimals: om.szDecimals,
      price: quickPrice,
    });
    if (next === null) return;
    setInputNotice(null);
    ticket.dispatch({ type: "enterSize", value: next });
  };
  const applyMax = (): void => {
    const next = maxOutcomeAmount({
      basis: orderBasis,
      szDecimals: om.szDecimals,
      maxQuote: availableQuote,
      maxShares: availableShares,
    });
    setInputNotice(null);
    ticket.dispatch({ type: "enterSize", value: next });
  };

  const modeSheet = useSheet<OutcomeOrderType>();
  const openMode = async (): Promise<void> => {
    const outcome = await modeSheet.present();
    if (outcome.status !== "confirmed" || outcome.value === orderType) return;
    pendingOrderType.current = outcome.value;
    setOrderTypeNonce((nonce) => nonce + 1);
  };

  // 盘口入口进 Pro 交易面：先把活跃市场对齐到当前结果 / 侧，Pro 面才落在同一档上。
  const openPro = (): void => {
    if (selectedTarget !== undefined) {
      tradeTarget.select({ kind: "outcome", locator: selectedTarget.slug });
    }
    router.push("/outcome-pro");
  };

  const detailCard = projectOutcomeDetailCard(market.browseMarket);
  const amountPrefix =
    orderBasis === "value" ? (om.quoteToken === "USDC" ? "$" : om.quoteToken) : "";
  const holdLabel =
    outcomeSide === "yes"
      ? i18n._(msg({ message: `Hold to Buy ${ph({ side: yesLabel })}` }))
      : i18n._(msg({ message: `Hold to Buy ${ph({ side: noLabel })}` }));
  return (
    <View className="flex-1" style={{ paddingTop: insets.top + 8 }}>
      <View className="flex-row items-center gap-3 px-gutter pb-1">
        <OutcomeOrderChromeButton
          testID="outcome-order-mode-trigger"
          accessibilityLabel={t`Order type`}
          symbol="slider.horizontal.3"
          name="options-outline"
          onPress={() => void openMode()}
        />
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          {detailCard === null ? (
            <View className="h-9 w-9 shrink-0 items-center justify-center rounded-card bg-fill-2">
              <Icon name="stats-chart-outline" size={18} color={colors.foreground} />
            </View>
          ) : (
            <OutcomeBrowseIcon card={detailCard} size={36} />
          )}
          <View className="min-w-0 flex-1">
            <Text
              testID="outcome-order-header-question"
              numberOfLines={1}
              className="text-label text-muted-foreground"
            >
              {market.browseMarket.name}
            </Text>
            <Text
              testID="outcome-order-header-outcome"
              numberOfLines={1}
              className="text-title font-bold text-foreground"
            >
              {headerOutcomeName}
            </Text>
          </View>
        </View>
        <OutcomeOrderChromeButton
          testID="outcome-order-close"
          accessibilityLabel={t({ message: "Close", context: "dialog-action" })}
          symbol="xmark"
          name="close"
          onPress={closeScreen}
        />
      </View>

      <View className="items-center pt-4">
        <View style={{ width: 240 }}>
          <OutcomeSideSwitch
            value={outcomeSide}
            yesLabel={i18n._(msg({ message: `Buy ${ph({ side: yesLabel })}` }))}
            noLabel={i18n._(msg({ message: `Buy ${ph({ side: noLabel })}` }))}
            onChange={(next) => ticket.dispatch({ type: "chooseOutcomeSide", outcomeSide: next })}
          />
        </View>
      </View>

      {orderType === "limit" && (
        <View className="px-gutter pt-5">
          <OutcomeLimitPriceField
            market={market}
            price={price}
            mid={mid}
            feedback={priceFeedback}
          />
        </View>
      )}

      <View className="items-center pt-7">
        <View className="flex-row items-baseline">
          {amountPrefix === "" ? null : (
            <Text className="text-display-lg font-mono-bold text-text-3">{amountPrefix}</Text>
          )}
          <Text
            testID="outcome-order-amount"
            allowFontScaling={false}
            className={`text-display-lg font-mono-bold tracking-tight ${amountDraft === "" ? "text-text-3" : "text-foreground"}`}
          >
            {amountDraft === "" ? "0" : amountDraft}
          </Text>
        </View>
        <Text testID="outcome-order-payout" className="pt-2 text-body text-muted-foreground">
          {i18n._(msg({ message: `If ${ph({ winner: winnerLabel })} wins, you receive` }))}{" "}
          <Text
            className={`font-mono-bold ${payout.kind === "value" ? "text-long" : "text-text-3"}`}
          >
            {payoutText}
          </Text>
        </Text>
      </View>

      <View className="flex-row items-center justify-center gap-2 pt-5">
        <View className="h-[27px] flex-row items-center gap-1 rounded-full bg-fill-2 px-2.5">
          <Text className="font-mono-bold text-label text-info">{chanceText}</Text>
          <Text className="text-label font-semibold text-foreground">
            <Trans>chance</Trans>
          </Text>
        </View>
        <Chip testID="outcome-order-order-book" onPress={openPro}>
          <Trans>Order book</Trans>
        </Chip>
      </View>

      <View className="flex-row items-center justify-center gap-2.5 px-gutter pt-3">
        {QUICK_AMOUNTS.map((amount) => (
          <View key={amount} className="w-16 flex-row">
            <Chip
              testID={`outcome-order-quick-${amount}`}
              fill
              disabled={orderBasis === "size" && quickPrice === undefined}
              onPress={() => applyQuickAmount(amount)}
            >
              {`+$${amount}`}
            </Chip>
          </View>
        ))}
        <View className="w-16 flex-row">
          <Chip testID="outcome-order-quick-max" fill onPress={applyMax}>
            <Trans>Max</Trans>
          </Chip>
        </View>
      </View>

      <View className="flex-1 justify-center">
        {showVerify ? (
          <View className="px-gutter">
            <WriteVerifyNotice
              testID="outcome-order-verify"
              onRecover={() => {
                if (isSubmitting || ticket.runtime.recoveryStatus.getState().isPending) return;
                void ticket.runtime.recoverUnknownOrder().then(presentOutcome);
              }}
              isRecovering={isRecovering}
              onClose={submission.dismissVerify}
              onVerified={() => {
                placeOrder.unresolved.resolve();
                submission.dismissVerify();
              }}
            />
          </View>
        ) : (
          <OutcomeAmountKeyboard onKey={applyKey} />
        )}
      </View>

      <View className="gap-1.5 px-gutter pb-2">
        <Row
          testID="outcome-order-price-shares"
          size="xs"
          label={i18n._(msg({ message: `Avg price · Shares` }))}
          value={priceSharesText}
        />
        <Row testID="outcome-order-available" size="xs" label={t`Available`} value={available} />
      </View>

      <View className="gap-2 px-gutter pb-2">
        <WriteResultRow notice={resultNotice} testIDPrefix="outcome-order-result" />
        {inputNotice !== null && (
          <Text
            testID="outcome-order-input-notice"
            accessibilityRole="alert"
            className="text-center text-caption text-warning"
          >
            {inputNotice}
          </Text>
        )}
        {blockedText !== null && (
          <Text
            testID="outcome-order-blocked"
            className="text-center text-caption text-muted-foreground"
          >
            {blockedText}
          </Text>
        )}
      </View>

      <View className="px-gutter" style={{ paddingBottom: insets.bottom + 8 }}>
        {isGateCta ? (
          <Button
            testID="outcome-order-gate-action"
            variant="primary"
            size="large"
            full
            onPress={submit}
          >
            {gate === "NotReady" ? <Trans>Sign in to trade</Trans> : <Trans>Enable trading</Trans>}
          </Button>
        ) : (
          <HoldButton
            testID="outcome-order-hold"
            variant={outcomeSide === "yes" ? "buy" : "sell"}
            size="large"
            full
            loading={isSubmitting}
            disabled={!canHold}
            progress={hold.progress}
            onHoldStart={hold.start}
            onHoldEnd={hold.cancel}
          >
            {holdLabel}
          </HoldButton>
        )}
      </View>

      <Sheet controller={modeSheet} testID="outcome-order-mode-native-sheet">
        <ChoiceSheet
          title={t`Order type`}
          testID="outcome-order-mode"
          value={orderType}
          options={[
            {
              value: "market",
              label: t`Market`,
              description: t`Buy now at the best available price`,
            },
            {
              value: "limit",
              label: t`Limit`,
              description: t`Set your price; fills only when the market reaches it`,
            },
          ]}
          onSelect={modeSheet.confirm}
        />
      </Sheet>
    </View>
  );
}

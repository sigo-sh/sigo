// 统一平仓 sheet（mobile-unified-close）—— 合并 市价/限价/追价 平仓为单一 sheet，内置 Market/Limit/Chase
// 下拉切换（对齐设计稿 sheets-position.jsx CloseSheet：价格框 + 右侧下拉浮层，非限价时价格框禁用显模式名）。
// 纯 presentational，由 PositionCloseSheet 容器在持仓面板的原生 sheet 内渲染（ADR-0233）；三种模式共用 perps 平仓票
// `usePositionCloseAction`（与 web 平仓弹窗同一张票）：草稿（pct↔size 双向 + 限价串）、lot 对齐可平量、
// Est. PnL、部分平仓 <$10 前置置灰、限价合法性（>0 且在 HL tick 上）、写命令与唯一裁决都在票里，
// 壳只渲染 `fields`、`dispatch` 编辑、按钮读 `action`。市价参考价口径由本壳给 mark。
//
// Chase Close（SIGLA-494）：方向 / 数量 / reduce-only / 边界裁决同在票里（chase 模式），
// 壳只提供距离输入与风险披露；现货活跃 Chase 数经 `useReadSpotChaseActiveCount` 与下单票同源注入。
//
// 市价平仓的只读 review（SIGLA-527）：**composer 永远保留**——点通用 `Close` 只是打开本 sheet，
// 绝不产生金融写入；只有 Market 模式点最终 CTA 之后，才按共享 `skipMarketCloseConfirm` 决定要不要
// 插一层 `MarketCloseReview`。该偏好只能跳过那一层，跳不过 composer、也不改已选数量 / 模式
// （skip=true 与 skip=false 走的是同一张平仓票的同一个 `action`、同一份已 compose 的命令）。
// review 期只把**可编辑区**摘掉，state 全留在本组件上，Back 回去逐字还原。
// Limit / Chase 两条臂完全不经这一层（它们各自的确认语义不在本票范围）。
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { WriteReceiptDisposition } from "@sigla/account";
import {
  useChaseBoundaryDraft,
  usePerpsBbo,
  usePositionCloseAction,
  type ChaseBoundaryDraft,
  type OrderTypeTab,
  type PerpMarket,
  type Position,
  type PositionCloseAction,
  type PositionCloseFields,
  type PositionCloseResult,
} from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";
import { useReadSpotChaseActiveCount } from "@sigla/spot";
import { setSkipMarketCloseConfirm, useSkipMarketCloseConfirm } from "@sigla/trade-settings";
import { projectChaseBoundaryPreview } from "@sigla/trading-kernel";

import { formatSignedUsd, pnlTone } from "../../../../platform/format/usd";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  Button,
  Field,
  FieldError,
  Icon,
  PercentSlider,
  RAD,
  Row,
  SheetHeader,
  toneClass,
} from "../../../../ui";
import { mobileChaseBoundaryPlatform } from "../../chaseBoundarySession";
import { ChaseDistanceField } from "../../ChaseDistanceField";
import { ChaseLifecycleNote } from "../../ChaseLifecycleNote";
import { ChasePriceRow } from "../../ChasePriceRow";
import { useOrderTypeLabels } from "../../orderTypeLabels";
import {
  useWriteReceiptPresenter,
  type WriteReceiptPresenter,
} from "../../useWriteReceiptPresenter";
import { WriteResultRow } from "../../WriteResultRow";
import { WriteVerifyNotice } from "../../WriteVerifyNotice";
import { MarketCloseReview } from "./MarketCloseReview";

// 逗号先归一成小数点再清洗（de-DE 等 locale 的小数键发 `,`，直接 strip 会把 `1,5` 变成 `15`）
const onlyDecimal = (text: string) => text.replace(/,/g, ".").replace(/[^0-9.]/g, "");

export type CloseMode = Extract<OrderTypeTab, "market" | "limit" | "chase">;

const CLOSE_MODES: readonly CloseMode[] = ["market", "limit", "chase"];

export function CloseSheet({
  position,
  market,
  markPrice,
  mid,
  onClose,
}: {
  position: Position;
  market: PerpMarket;
  markPrice: string | undefined;
  /** 限价委托价的默认值 / 「最优」价源（mid）。切到限价时预填一次。 */
  mid: string | undefined;
  /** 关闭 sheet（标题栏 × 按钮）。 */
  onClose: () => void;
}) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const isLong = position.isLong;
  const [mode, setMode] = useState<CloseMode>("market");
  const [typeOpen, setTypeOpen] = useState(false);
  // 市价平仓的只读 review 是否在场（SIGLA-527）。只在 Market 模式下会被置真——review 期整个
  // 类型下拉都不在场，故不存在「review 开着却切走模式」的态。
  const [isReviewingMarketClose, setIsReviewingMarketClose] = useState(false);
  const isLimit = mode === "limit";
  const isChase = mode === "chase";

  // 平仓方向由持仓决定（多仓卖出平、空仓买入平）——规则归 entity，写侧 `limitClose` 取的同一条。
  // 追价参照价与限价预填共用它：两者都是「这笔平仓会按哪个方向成交」。
  const closeSide = position.exitSide;
  const bbo = usePerpsBbo([market.coin])[market.coin];
  // 平仓面默认按 % 表达距离（与 web `perps-close` 面同档）。
  const chaseBoundary = useChaseBoundaryDraft(
    { surface: "perps-close", market, side: closeSide, bbo },
    mobileChaseBoundaryPlatform,
  );
  // 回执由内核分类（平仓单 / Chase 启动同一信封），壳只呈现（ADR-0187）；本面就是 sheet：受理即关、
  // toast 等 sheet 退出后露面，留面（retry / verify）时结果行落在 sheet 里（ADR-0204 决策 4）。
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });
  const presentReceipt = (receipt: PositionCloseResult): WriteReceiptDisposition =>
    presenter.present(receipt, formatOrderFeedback(receipt, i18n));
  const readOtherChaseActiveCount = useReadSpotChaseActiveCount();
  // 成交价源：市价用 mark，限价用合法委托价，追价用首腿 maker 价（都无效则 estPnl=null）——全在票里。
  const ticket = usePositionCloseAction(
    mode === "chase"
      ? {
          position,
          market,
          mode: "chase",
          bbo,
          boundary: {
            enabled: chaseBoundary.enabled,
            unit: chaseBoundary.unit,
            value: chaseBoundary.value,
          },
          readOtherChaseActiveCount,
        }
      : mode === "limit"
        ? { position, market, mode: "limit" }
        : { position, market, mode: "market", mid: markPrice },
  );
  const { fields, dispatch } = ticket;
  const { pct, sizeText, price } = fields;
  const setPrice = (next: string) => {
    dispatch({ type: "editPrice", price: next });
  };
  const setFromSize = (raw: string) => {
    dispatch({ type: "editSize", raw });
  };
  const chaseBoundaryPreview = projectChaseBoundaryPreview(
    closeSide,
    fields.chase?.boundary.boundaryPrice ?? null,
  );

  // 用户是否手动改过委托价——改过则切换模式时不再覆盖（尊重输入）。
  const priceTouched = useRef(false);
  const onPriceEdit = (text: string) => {
    priceTouched.current = true;
    setPrice(onlyDecimal(text));
  };

  // 切模式为事件驱动（非 effect）：切到限价且价格空/未手改 → 预填 mid（与限价下单同源）。mid 是交易屏
  // 核心实时数据，打开 sheet 时基本已就绪；极端未就绪则留空，由票的限价裁决挡提交、用户可自填。
  const selectMode = (next: CloseMode) => {
    setMode(next);
    setTypeOpen(false);
    if (next === "limit" && !priceTouched.current && mid !== undefined) {
      // 预填价会被原样提交（`limitClose` 的 `roundToValidTick(price, side)`）⇒ 回填走同一个
      // 「协议量化」门、同取平仓方向，用户看到的和签掉的必须是同一个数（ADR-0134 决策 1）。
      setPrice(market.roundToValidTick(mid, closeSide));
    }
  };

  const changeMarketCloseReview = (reviewing: boolean) => {
    setIsReviewingMarketClose(reviewing);
    // 进 review 顺手收起类型下拉：它是锚在价格行上的绝对定位浮层，而价格行在 review 期离场，
    // 不收的话 Back 回来会看到一个悬在半空的下拉。
    if (reviewing) setTypeOpen(false);
  };

  const rounded = Math.round(pct);

  return (
    <>
      <SheetHeader title={<Trans>Close position</Trans>} />
      <View testID="close-sheet-body" className="mx-5">
        {/* 头部 meta：币对 · 逐仓/全仓 · 多/空(着色) · 杠杆（点分隔行，对齐 mockup PosMetaLine） */}
        <View className="mb-4 flex-row flex-wrap items-center gap-1.5">
          <Text className="text-body font-semibold text-foreground">{market.displayName}</Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className="text-body font-semibold text-muted-foreground">
            {position.isIsolated ? t`Isolated` : t`Cross`}
          </Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className={`text-body font-semibold ${toneClass(isLong ? "long" : "short")}`}>
            {isLong ? t`Long` : t`Short`}
          </Text>
          <Text className="font-normal text-body text-text-3">·</Text>
          <Text className="text-body font-semibold text-muted-foreground">
            {position.leverage}×
          </Text>
        </View>

        {/* 开仓价 + 标记价（纯行、无底框，对齐 mockup） */}
        <Row
          label={t`Entry price`}
          value={market.formatOfficialPriceFormatted(position.entryPrice.toString())}
          sub="USDC"
        />
        <Row
          label={t`Mark price`}
          value={markPrice ? market.formatOfficialPriceFormatted(markPrice) : "—"}
          sub="USDC"
        />

        {/* 只读 review 期把**可编辑区**整段摘掉（价格 / 类型 / 追价 / 数量 / 滑块 / 摘要）：
          state 全住在本组件上，Back 回来逐字还原，用户已 compose 的东西一样不丢。 */}
        {!isReviewingMarketClose && (
          <>
            {/* 价格 + 订单类型下拉（Binance 式，非 tab）：Market 时左侧价格框禁用、浮动 label 改印订单类型 */}
            <View className="mb-3.5 mt-3.5 flex-row items-center gap-2">
              <Field
                className="flex-1"
                // 可见 label 在非限价时是「市价 / 追价」这类类型名，读屏仍该念这格是价格 ⇒ 两者分开传。
                label={isLimit ? t`Price` : orderTypeLabels[mode]}
                accessibilityLabel={t`Price`}
                value={isLimit ? price : ""}
                onChangeText={onPriceEdit}
                editable={isLimit}
                inputMode="decimal"
              />
              <View className="relative" style={{ zIndex: 20 }}>
                <Pressable
                  testID="close-mode-trigger"
                  onPress={() => setTypeOpen((o) => !o)}
                  className="flex-row items-center justify-between gap-2 bg-fill-2 px-3.5"
                  style={{ height: 52, minWidth: 108, borderRadius: RAD.card }}
                >
                  <Text className="text-body font-bold text-foreground">
                    {orderTypeLabels[mode]}
                  </Text>
                  <Icon
                    name={typeOpen ? "chevron-up" : "chevron-down"}
                    size={15}
                    color={colors.mutedForeground}
                  />
                </Pressable>
                {typeOpen && (
                  <View
                    className="absolute right-0 overflow-hidden rounded-card border border-hair bg-fill-3"
                    style={{ top: "100%", marginTop: 6, minWidth: 108, zIndex: 30 }}
                  >
                    {CLOSE_MODES.map((k) => {
                      const on = mode === k;
                      return (
                        <Pressable
                          key={k}
                          testID={`close-mode-${k}`}
                          onPress={() => selectMode(k)}
                          className="flex-row items-center justify-between gap-2 px-3.5 py-3"
                        >
                          <Text
                            className={`text-body font-bold ${on ? "text-primary" : "text-muted-foreground"}`}
                          >
                            {orderTypeLabels[k]}
                          </Text>
                          {on && <Icon name="checkmark" size={15} color={colors.primary} />}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>

            {isChase && fields.chase !== null && (
              <ChaseCloseFields
                market={market}
                draft={fields.chase}
                boundary={chaseBoundary}
                preview={chaseBoundaryPreview}
              />
            )}

            {/* 平仓数量（可编辑，pct↔size 双向）——框名由浮动 label 承载，不再在框外印一遍 */}
            <Field
              className="mb-3.5"
              label={t`Close size`}
              value={sizeText}
              onChangeText={(t) => setFromSize(onlyDecimal(t))}
              onClear={() => setFromSize("")}
              inputMode="decimal"
              unit={market.coin}
            />

            <View className="mt-1.5">
              <PercentSlider
                value={pct}
                onChange={(percent) => dispatch({ type: "selectPercent", percent })}
              />
            </View>

            {/* 本次平仓量 + 预计盈亏（纯行、无底框，对齐 mockup Close Amount + Est. PnL） */}
            <View className="mt-3.5">
              <Row
                label={t`Close size`}
                value={`${sizeText.length > 0 ? sizeText : "0"} ${market.coin}`}
              />
              <Row
                label={t`Estimated PnL`}
                value={fields.estPnl !== null ? formatSignedUsd(fields.estPnl) : "—"}
                tone={fields.estPnl !== null ? pnlTone(fields.estPnl) : "neutral"}
                sub="USDC"
              />
            </View>

            {fields.exceedsPosition && (
              <FieldError className="mt-2">
                <Trans>Reduce Only Too Large</Trans>
              </FieldError>
            )}

            {fields.belowMinNotional && (
              <FieldError className="mt-2">
                <Trans>Partial close notional must be at least $10</Trans>
              </FieldError>
            )}
          </>
        )}

        <CloseSheetResult presenter={presenter} action={ticket.action} onClose={onClose} />

        <View className="mt-4">
          {mode === "market" ? (
            <MarketCloseSubmit
              market={market}
              ticket={ticket}
              rounded={rounded}
              presenter={presenter}
              onReceipt={presentReceipt}
              onClose={onClose}
              isReviewing={isReviewingMarketClose}
              onReviewingChange={changeMarketCloseReview}
            />
          ) : (
            <CloseSubmitButton
              mode={mode}
              rounded={rounded}
              action={ticket.action}
              presenter={presenter}
              onReceipt={presentReceipt}
              onAccepted={onClose}
            />
          )}
        </View>
      </View>
    </>
  );
}

/**
 * 追价专属区块：实时首腿价 + 最大追价距离 + 常驻风险披露。
 * 与下单面用的是同一组组件、同一套共享裁决——本组件只做格式化，不算任何派生。
 */
function ChaseCloseFields({
  market,
  draft,
  boundary,
  preview,
}: {
  readonly market: PerpMarket;
  readonly draft: NonNullable<PositionCloseFields["chase"]>;
  readonly boundary: ChaseBoundaryDraft;
  readonly preview: ReturnType<typeof projectChaseBoundaryPreview>;
}) {
  return (
    <View className="mb-3.5 gap-2.5">
      <ChasePriceRow
        testID="chase-close-price"
        price={
          draft.currentPrice === null
            ? "—"
            : market.formatOfficialPriceFormattedForDisplay(draft.currentPrice, draft.currentPrice)
        }
      />
      <ChaseDistanceField
        bindsOrderFormFocus={false}
        testIDPrefix="chase-close-distance"
        controller={boundary}
        preview={
          preview === null
            ? null
            : {
                label: preview.label,
                price: market.formatOfficialPriceFormatted(preview.boundaryPrice),
              }
        }
      />
      <ChaseLifecycleNote testID="chase-close-lifecycle-note" />
    </View>
  );
}

/**
 * 市价平仓的提交臂（SIGLA-527 起自带只读 review）。
 *
 * 两条路提交的是**同一个 action、同一份 command**——`skipMarketCloseConfirm` 只决定中间插不插 review，
 * 既跳不过 composer 也改不了数量 / 模式。偏好在**点 CTA 那一刻**读一次：review 里勾「不再提示」
 * 只对下一次生效，本次仍由用户自己按确认（与下单确认页同一条规矩）。
 *
 * 本组件在 review 期**保持挂载**：action 与它的 in-flight 状态都住在这里，review 只是它的另一种呈现。
 * 门仍然只有 `run()` 一处裁决（壳不重建判据）；壳只读成品动作已经公开的 `reason.kind`，
 * 用它决定「先开门还是先确认」——门没开时直接 `run()` 去开门 UI，不摆一张确认页。
 */
function MarketCloseSubmit(input: {
  readonly market: PerpMarket;
  readonly ticket: PositionCloseAction;
  readonly rounded: number;
  readonly presenter: WriteReceiptPresenter;
  readonly onReceipt: (receipt: PositionCloseResult) => WriteReceiptDisposition;
  readonly onClose: () => void;
  readonly isReviewing: boolean;
  readonly onReviewingChange: (reviewing: boolean) => void;
}) {
  const skipReview = useSkipMarketCloseConfirm();
  const { action, fields } = input.ticket;
  const label = <CloseSubmitLabel mode="market" rounded={input.rounded} />;

  const runClose = () => {
    input.presenter.clear();
    void action.run().then((outcome) => {
      // 受理就直接关 sheet，**不**先退回 composer：sheet 的下滑动画有 ~280ms（ADR-0176），中间退回去会让
      // 可编辑区在关闭动画底下闪一帧。留面（被拒 / 未发出 / 结果不明）与门挡下才回 composer——用户能就着
      // 结果行改数量重来，或按 verify 提示去核实（停在只读页反而什么都做不了）。
      if (outcome.ran) {
        if (input.onReceipt(outcome.result) === "close") {
          input.onClose();
          return;
        }
      } else {
        input.presenter.presentBlocked(outcome.reason, action.unresolved);
      }
      input.onReviewingChange(false);
    });
  };

  if (input.isReviewing) {
    return (
      <MarketCloseReview
        market={input.market}
        plan={fields}
        confirmLabel={label}
        isSubmitting={action.isPending}
        isConfirmDisabled={action.disabled}
        isDontShowAgain={skipReview}
        onDontShowAgainChange={setSkipMarketCloseConfirm}
        onConfirm={runClose}
        onBack={() => {
          input.onReviewingChange(false);
        }}
      />
    );
  }

  return (
    <Button
      loading={action.isPending}
      testID="market-close-cta"
      variant="primary"
      size="large"
      full
      disabled={action.disabled}
      onPress={() => {
        // 门没开（未连接 / 待授权）时不摆确认页：门开了才谈得上「确认这一笔」，此时唯一有意义的
        // 动作是让 `run()` 去开门 UI。这条也顺带堵住「门没开 ⇒ 不 disabled」那格——裁决不通过
        // （数量为 0 / 部分平仓 <$10）却仍能进 review、还把 min-notional 提示一起藏掉的空窗。
        if (skipReview || action.reason?.kind === "gate") {
          runClose();
          return;
        }
        input.onReviewingChange(true);
      }}
    >
      {label}
    </Button>
  );
}

function CloseSubmitButton(input: {
  readonly mode: CloseMode;
  readonly rounded: number;
  readonly action: PositionCloseAction["action"];
  readonly presenter: WriteReceiptPresenter;
  readonly onReceipt: (receipt: PositionCloseResult) => WriteReceiptDisposition;
  readonly onAccepted: () => void;
}) {
  return (
    <Button
      loading={input.action.isPending}
      variant="primary"
      size="large"
      full
      disabled={input.action.disabled}
      onPress={() => {
        input.presenter.clear();
        void input.action.run().then((outcome) => {
          if (!outcome.ran) {
            input.presenter.presentBlocked(outcome.reason, input.action.unresolved);
            return;
          }
          if (input.onReceipt(outcome.result) === "close") input.onAccepted();
        });
      }}
    >
      <CloseSubmitLabel mode={input.mode} rounded={input.rounded} />
    </Button>
  );
}

/**
 * 留面时的结果行（被拒原因 / 未发出 / 门挡下）+ verify 提示。verify 提示直接读该持仓写目标的锁态：
 * 关掉 sheet 再开照样在，直到回读得出结论或用户确认「我已核实」（ADR-0204 决策 3）。
 */
function CloseSheetResult(input: {
  readonly presenter: WriteReceiptPresenter;
  readonly action: PositionCloseAction["action"];
  readonly onClose: () => void;
}) {
  return (
    <>
      <WriteResultRow
        notice={input.presenter.notice}
        testIDPrefix="close-result"
        className="mt-3.5"
      />
      {input.action.unresolved.isUnresolved && (
        <WriteVerifyNotice
          testID="close-verify"
          className="mt-3.5"
          onClose={input.onClose}
          onVerified={() => {
            input.action.unresolved.resolve();
            input.onClose();
          }}
        />
      )}
    </>
  );
}

/**
 * 提交按钮文案：三种模式 × 部分/全部平仓；`rounded` 为 100 时不带百分比。
 *
 * ⚠️ 插值刻意写成 `input.rounded` 而非解构后的 `rounded`：lingui 按占位符**表达式形态**定 msgid
 * （成员访问 → `{0}`，裸标识符 → `{rounded}`），解构会静默换掉既有 msgid 并丢掉已有译文。
 */
function CloseSubmitLabel(input: { readonly mode: CloseMode; readonly rounded: number }) {
  if (input.rounded >= 100) {
    if (input.mode === "chase") return <Trans>Chase close</Trans>;
    if (input.mode === "limit") return <Trans>Limit close</Trans>;
    return <Trans>Market close</Trans>;
  }
  if (input.mode === "chase") return <Trans>Chase close · {input.rounded}%</Trans>;
  if (input.mode === "limit") return <Trans>Limit close · {input.rounded}%</Trans>;
  return <Trans>Market close · {input.rounded}%</Trans>;
}

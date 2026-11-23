// 挂单卡（resting open order）+ 行级动作折叠层。从 PositionsOrdersPanel 拆出：面板已过 500 行门槛，
// 且三张卡各自独立演进。卡本体纯视觉，撤单/改单动作由 OrderCardRow 按 oid 折出后注入。
import { Pressable, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { CancelOrderActionFactory, Order, PerpMarket } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import { formatDateTime, formatPercent, withThousands } from "@sigla/shared-kernel";
import { shareDmCard } from "@sigla/social/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { CardButton, GridCell, Icon, Tag, toneClass } from "../../../ui";
import { useOrderTypeLabels } from "../orderTypeLabels";
import type { MobileCancelFeedback } from "../useMobileCancelFeedback";
import { CardMarketTitle } from "./CardMarketTitle";
import { canModifyOrderField } from "./modify/orderModifyFields";
import type { OrderSheetSubject } from "./OrderActionSheet";
import { orderPriceText, orderValueText } from "./orderCardTexts";

const TRIGGER_CONDITIONS_NA = msg({ message: "N/A" });

/** Trigger Conditions 格文案（价格带 `$`，照设计稿）：trailing stop 拼激活价/回撤%，普通触发单拼 `Trigger $px`，都拼不出就回原始串或 N/A。 */
function triggerConditionsText(order: Order, market: PerpMarket | undefined, i18n: I18n): string {
  if (order.isTrailingStop) {
    const cond = order.trailingStopTriggerCondition;
    if (cond === null || market === undefined) return order.triggerCondition;
    // 回撤%是无量纲值（已是百分数），走 `formatPercent` 出口，不在 callsite 裸 `.toFixed`（ADR-0132 决策 5）。
    const retracement = withThousands(formatPercent(cond.retracementPercent, 0));
    return cond.state === "pending"
      ? i18n._(
          msg({
            message: `Activation ${ph({ activation: `$${market.formatOfficialPriceFormatted(cond.activationPrice)}` })} / Retracement ${ph({ retracement })}%`,
          }),
        )
      : i18n._(
          msg({
            message: `Retracement ${ph({ retracement })}% / Best ${ph({ best: `$${market.formatOfficialPriceFormatted(cond.bestPrice)}` })}`,
          }),
        );
  }
  if (order.isTrigger) {
    return market === undefined
      ? order.triggerCondition
      : i18n._(
          msg({
            message: `Trigger ${ph({ price: `$${market.formatOfficialPriceFormatted(order.triggerPrice)}` })}`,
          }),
        );
  }
  return i18n._(TRIGGER_CONDITIONS_NA);
}

export function OrderCard({
  order,
  market,
  leverage,
  last,
  cancelDisabled = false,
  cancelPending = false,
  onCancel,
  onEdit,
  onSelectMarket,
  onViewAttachedTpsl,
}: {
  order: Order;
  market: PerpMarket | undefined;
  /** 同 coin 持仓的杠杆（账户在该 asset 上的设置）；无持仓不出 tag——挂单本身不带杠杆事实。 */
  leverage: number | undefined;
  last: boolean;
  cancelDisabled?: boolean;
  cancelPending?: boolean;
  /** 撤单；缺省 = 只读视角（vault 详情，SIGLA-989），不出 Cancel 按钮。 */
  onCancel?: (() => void) | undefined;
  /** 打开 Edit Order 面；缺省（无格可改 / market 未解析）时不出 Edit 按钮。 */
  onEdit: (() => void) | undefined;
  /** 切到入口交出的市场（行装配层转给 canonical `selectMarket`）；缺省 = 市场名不可点。 */
  onSelectMarket?: ((coin: string) => void) | undefined;
  /** 打开随单 TP/SL 只读详情；缺省（无腿 / market 未解析）时该格无入口。 */
  onViewAttachedTpsl?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  // Market 文案取 trade 域订单类型标签单点，杜绝与下单/确认面分叉。
  const marketLabel = useOrderTypeLabels().market;
  // 创建时间跟随应用 locale（字段顺序 / 分隔符由 locale 定），时制恒 24 小时、时区恒设备本地。
  // 取的是当前权威快照的 timestamp——HL modify 会以新 oid + 新 timestamp 建 replacement 单，
  // 故改单后这里自然显示新单时间，卡内不留旧单历史。
  const timeText = formatDateTime(order.timestamp, i18n.locale);
  const priceText = orderPriceText(order, market, marketLabel);
  // market 未解析时没有 formatter，卡面一律 —（与价格格同口径）。
  const valueText = market ? orderValueText(order, marketLabel) : "—";
  // Size = 当前剩余量，partial fill 时折出「剩余 / 原始」一体展示（照设计稿，不再单开 Original size 格）；
  // 已成交量由 `fillProgressText` 派生，UI 不做 `origSz − sz` 裸算。整仓 TP/SL 的双零哨兵渲染成 Close Position。
  const isPartiallyFilled =
    !order.closesEntirePosition && !order.size.isEqualTo(order.originalSize);
  const sizeText = order.closesEntirePosition
    ? t`Close Position`
    : market
      ? isPartiallyFilled
        ? `${market.formatSizeFormatted(order.size)} / ${market.formatSizeFormatted(order.originalSize)} ${order.coin}`
        : `${market.formatSizeFormatted(order.size)} ${order.coin}`
      : "—";
  const triggerConditionsValue = triggerConditionsText(order, market, i18n);
  // 随单 TP/SL（SIGLA-497）：每种 kind 至多一条腿时才有唯一价格可显示；
  // 出现分批（同 kind ≥2 条）时该值会失真，退回只读详情入口——不猜哪一条腿代表这一格。
  const tpslIsSingleValued = order.takeProfitLegs.length <= 1 && order.stopLossLegs.length <= 1;
  const tpText =
    market && order.takeProfitLegs.length === 1
      ? `$${market.formatOfficialPriceFormatted(order.takeProfitLegs[0].triggerPrice)}`
      : undefined;
  const slText =
    market && order.stopLossLegs.length === 1
      ? `$${market.formatOfficialPriceFormatted(order.stopLossLegs[0].triggerPrice)}`
      : undefined;
  return (
    <View className={`py-3.5 ${last ? "" : "border-b border-hair"}`}>
      {/* 头部：名称/方向类型 tag ｜ 右上 Edit/Cancel（照设计稿，替换旧「Open」静态标签与逐格铅笔）。 */}
      <View className="mb-3 flex-row items-center justify-between">
        <View>
          <CardMarketTitle
            coin={order.coin}
            market={market}
            testID={`order-market-${order.oid}`}
            onSelectMarket={onSelectMarket}
          />
          {/* 方向 tag 取 `directionLabel`（Long/Short/Close Long/Close Short），色仍按 isBuy——
              与 web `OpenOrdersView` 同一口径（SIGLA-8xx）。 */}
          <View className="mt-0.5 flex-row gap-1.5">
            <Tag tone={order.isBuy ? "up" : "down"}>{order.directionLabel}</Tag>
            {/* Chase 腿 wire orderType 恒 Limit，按 cloid 解码判改印 Chase（SIGLA-1316）。 */}
            <Tag>{order.isChaseLeg ? t`Chase` : order.orderType}</Tag>
            {leverage !== undefined && <Tag>{`${String(leverage)}×`}</Tag>}
          </View>
        </View>
        <View className="flex-row items-center gap-1.5">
          {onCancel !== undefined && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Share order`}
              testID={`order-share-${order.oid}`}
              hitSlop={8}
              onPress={() => {
                shareDmCard({
                  kind: "order",
                  ref: String(order.oid),
                  payload: {
                    kind: "order",
                    snapshotAt: new Date().toISOString(),
                    coin: order.coin,
                    displayName: market?.displayName ?? order.coin,
                    isBuy: order.isBuy,
                    directionLabel: order.directionLabel,
                    orderType: order.isChaseLeg ? "Chase" : order.orderType,
                    size: order.size.toFixed(),
                    originalSize: order.originalSize.toFixed(),
                    price: order.hasLimitPrice ? order.limitPrice.toFixed() : null,
                    triggerPrice: order.isTrigger ? order.triggerPrice.toFixed() : null,
                    isTrigger: order.isTrigger,
                    isTrailingStop: order.isTrailingStop,
                    reduceOnly: order.reduceOnly,
                    closesEntirePosition: order.closesEntirePosition,
                  },
                });
              }}
              className="active:opacity-60"
            >
              <Icon name="share-outline" size={14} color={colors.text3} />
            </Pressable>
          )}
          {onEdit !== undefined && (
            <CardButton
              size="sm"
              label={t`Edit`}
              disabled={cancelPending}
              onPress={onEdit}
              testID={`order-edit-${order.oid}`}
            />
          )}
          {onCancel !== undefined && (
            <CardButton
              size="sm"
              label={cancelPending ? t`Canceling…` : t`Cancel`}
              tone="short"
              disabled={cancelDisabled}
              loading={cancelPending}
              onPress={onCancel}
              testID={`order-cancel-${order.oid}`}
            />
          )}
        </View>
      </View>
      <Text
        className="mb-2.5 font-mono text-caption text-text-3"
        testID={`order-time-${order.oid}`}
      >
        {timeText}
      </Text>

      {/* 数值网格（3 列，照设计稿 6 格）：价格 / 数量 / 委托价值 ｜ 成交 / 只减仓 / 触发条件 */}
      <View className="flex-row flex-wrap">
        <GridCell label={t`Price`} value={priceText} testID={`order-price-${order.oid}`} />
        <GridCell label={t`Size`} value={sizeText} testID={`order-size-${order.oid}`} />
        <GridCell
          label={t`Order Value`}
          value={valueText}
          align="right"
          testID={`order-value-${order.oid}`}
        />
        <GridCell
          label={t`Filled`}
          value={order.fillProgressText}
          testID={`order-filled-${order.oid}`}
        />
        <GridCell label={t`Reduce Only`} value={order.reduceOnly ? t`Yes` : t`No`} />
        <GridCell
          label={t`Trigger Conditions`}
          value={triggerConditionsValue}
          tone={triggerConditionsValue === i18n._(TRIGGER_CONDITIONS_NA) ? "neutral" : undefined}
          align="right"
          testID={`order-trigger-${order.oid}`}
        />
        {/* 随单 TP/SL 通栏（与持仓卡同构）：仅挂了才出，没挂不占位。只读 ⇒ 尾标 › 而非 ✎；
            `hasAttachedTpsl` 是 published language，壳不数 legs 也不猜——分批时价格位退回 View。 */}
        {order.hasAttachedTpsl && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t`View attached TP/SL`}
            disabled={onViewAttachedTpsl === undefined}
            onPress={onViewAttachedTpsl}
            testID={`order-attached-tpsl-${order.oid}`}
            className="w-full flex-row items-center gap-1.5 py-1 active:opacity-60"
          >
            <Text className="font-normal text-label text-text-3">{t`TP/SL`}</Text>
            {tpslIsSingleValued ? (
              <Text className="text-label font-mono-semibold">
                <Text className={toneClass(tpText === undefined ? "neutral" : "long")}>
                  {tpText ?? "—"}
                </Text>
                <Text className="text-text-3">{" / "}</Text>
                <Text className={toneClass(slText === undefined ? "neutral" : "short")}>
                  {slText ?? "—"}
                </Text>
              </Text>
            ) : (
              <Text className="text-label font-semibold text-primary">{t`View`}</Text>
            )}
            {onViewAttachedTpsl !== undefined && (
              <Icon name="chevron-forward" size={12} color={colors.mutedForeground} />
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

// 单行挂单：把「一次取门」的 action 工厂按本行 oid 折成成品动作，再喂给纯视觉的 OrderCard。
// 抽成组件是为了让 OrderCard 保持 presentational——折叠动作/发起提交都留在这层。
export function OrderCardRow({
  order,
  market,
  leverage,
  last,
  cancelActionFor,
  feedback,
  allowEdit = true,
  onSelectMarket: onSelectMarketProp,
  onOpenSheet,
}: {
  order: Order;
  market: PerpMarket | undefined;
  leverage: number | undefined;
  last: boolean;
  cancelActionFor: CancelOrderActionFactory;
  feedback: MobileCancelFeedback;
  /** History 屏挂单 tab 复用本卡时不带 Edit（SIGLA-829）：撤单跨 Trade/History 同源，改单仍只在 Trade 出。 */
  allowEdit?: boolean;
  /** 市场名的去向；缺省 = canonical `selectMarket`（非 Trade 宿主传「选市场 + 跳交易页」，SIGLA-1064）。 */
  onSelectMarket?: (coin: string) => void;
  /** 呈现改单 / 随单 TP/SL 详情：sheet 归挂单区（`OrderActionSheet`），本行只交出主体。 */
  onOpenSheet: (subject: OrderSheetSubject) => void;
}) {
  const onSelectMarket = onSelectMarketProp ?? selectPerpMarket;
  // market 查不到 = 没有 assetIndex，撤不了（与内核 toCancelSpecs 丢弃同口径）→ 该行不折 action、按钮置灰。
  const cancelAction = market ? cancelActionFor({ market, oid: order.oid }) : undefined;
  // 至少一格可改才出 Edit（`canModifyOrderField` 与内核计划器同一矩阵）；面内只渲染可改的格。
  const editable =
    allowEdit && (["price", "size"] as const).some((field) => canModifyOrderField(order, field));
  return (
    <OrderCard
      order={order}
      market={market}
      leverage={leverage}
      last={last}
      cancelDisabled={cancelAction === undefined || cancelAction.disabled}
      cancelPending={cancelActionFor.pendingOid === order.oid}
      onCancel={() => {
        if (cancelAction) void feedback.cancelOrder(cancelAction);
      }}
      // market 未解析 ⇒ 没有 assetIndex，改不了，Edit 按钮不出（与撤单置灰同口径）。
      onEdit={
        market === undefined || !editable
          ? undefined
          : () => onOpenSheet({ kind: "modify", oid: order.oid })
      }
      // 切市场：入口交出本单 canonical coin，转给宿主给的去向（缺省 = 唯一写入口，无路由、无本地选中态）。
      onSelectMarket={onSelectMarket}
      // 随单 TP/SL 只读详情：无腿或 market 未解析（没有 formatter）就不折入口。
      onViewAttachedTpsl={
        market === undefined || !order.hasAttachedTpsl
          ? undefined
          : () => onOpenSheet({ kind: "attachedTpsl", order, market })
      }
    />
  );
}

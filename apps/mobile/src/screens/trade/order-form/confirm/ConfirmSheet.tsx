// 下单确认 sheet body —— 纯 presentational，由 OrderConfirmSheet 容器放进功能自持的原生 sheet（ADR-0233）；
// 指标释义（强平价 / 滑点 / 费率）是叠放其上的子 sheet，Done / 下拉回到确认页。
// 摘要数字全来自 headless（estimate=MarginService 编排；强平价 / 滑点=ticket footer 值状态、
// 费率=Order Ticket 投影中的 HL 实际生效档），本文件只做百分比/金额格式化。真提交在 OrderConfirmSheet 容器内走
// useMobileOrderSubmit（ADR-0046）；pending 期按钮 spinner + disabled，由容器注入 isSubmitting。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  OrderConfirmation,
  OrderConfirmationOrder,
  OrderSide,
  PerpMarket,
  PerpsOrderTicketFields,
  PerpsSideVerdict,
} from "@sigla/perps";
import { isBuy } from "@sigla/perps/shell";
import { formatOfficialQuote, formatRatioPercent, withThousands } from "@sigla/shared-kernel";
import { maxSlippageBpsToPercent, type FooterCell } from "@sigla/trading-kernel";
import { feeRateInfoText } from "@sigla/trading-kernel/headless";

import { Button, Callout, Row, SheetHeader, Tag, useSheetWith } from "../../../../ui";
import { ChaseLifecycleNote } from "../../ChaseLifecycleNote";
import { OrderConfirmDontShowAgainRow } from "../../DontShowAgainRow";
import { useOrderTypeLabels } from "../../orderTypeLabels";
import { TicketMetricInfoSheet, type TicketMetricInfo } from "../../TicketRows";
import { TIF_LABEL } from "../../tifPresentation";
import { formatTwapRuntime } from "../../twapPresentation";
import {
  DASH,
  formatEstimatedFee,
  formatFeeRate,
  formatScaleLeg,
} from "../orderSummaryPresentation";
import { LIQUIDATION_ABSENT_INFO, SLIPPAGE_INFO } from "../tradeInfoCopy";
import { AttachedTpslConfirmRows } from "./AttachedTpslConfirmRows";

/**
 * 订单类型专属摘要行（夹在「数量」与「保证金」之间）——只读冻结的确认 view model（与提交同源），
 * 按 `order.kind` 选行模板；价格已在内核按 side 量化到合法 tick，这里只负责千分位格式化。
 */
function TypeRows({ market, order }: { market: PerpMarket; order: OrderConfirmationOrder }) {
  const { t, i18n } = useLingui();

  // Chase 没有委托价可确认——首腿价随 BBO 实时决定（`decideChasePrice`），确认页只能诚实地写
  // 「Chase」；能冻结的只有启动时一次性折出的边界价（此后不随 BBO 漂移，ADR-0103）。
  if (order.kind === "chase") {
    return (
      <>
        <Row size="sm" testID="chase-confirm-price" label={t`Price`} value={t`Chase`} />
        <Row
          size="sm"
          testID="chase-confirm-max-distance"
          label={t`Maximum chase distance`}
          value={
            order.boundaryPrice === null
              ? t`No limit`
              : market.formatOfficialPriceFormatted(order.boundaryPrice)
          }
          sub={order.boundaryPrice === null ? undefined : "USDC"}
        />
        {/* 稿 L2462：追价每条腿都是新的 ALO，确认页把这件事明说。 */}
        <Row size="sm" label={t`Execution`} value={t`Post only`} sub="ALO" />
      </>
    );
  }

  if (order.kind === "twap") {
    return (
      <View>
        {/* 外层 View 的 testID 是既有 flow 的锚点（容器无文本，只能证明「这一段渲染了」）；
            Row 自己再挂一个 testID，值才落在可断言的文本节点上（SIGLA-496）。 */}
        <View testID="twap-confirm-runtime">
          <Row
            size="sm"
            testID="twap-confirm-runtime-value"
            label={t`Runtime`}
            value={formatTwapRuntime(order.minutes)}
          />
        </View>
        <Row
          size="sm"
          label={t`Size per Suborder`}
          value={
            order.sizePerSuborder === null
              ? DASH
              : `~${market.formatApproxSize(order.sizePerSuborder)} ${market.coin}`
          }
        />
        {/* 本单预估费用金额（SIGLA-496）不再单开一行：稿把「费用」收进底部独立分区，
            取的是同一枚 `confirmation.fee.estimated`，两处并存只会让同一个数在一页里出现两遍。 */}
        {order.randomize && <Row size="sm" label={t`Randomize`} value={t`On`} />}
        {order.trigger && (
          <Row
            size="sm"
            label={t`Trigger Price`}
            value={market.formatOfficialPriceFormatted(order.trigger.price)}
            sub="USDC"
          />
        )}
        {order.priceBound && (
          <>
            <View testID="twap-confirm-price-bound">
              <Row
                size="sm"
                label={order.priceBound.kind === "max" ? t`Max Price` : t`Min Price`}
                value={market.formatOfficialPriceFormatted(order.priceBound.value)}
                sub="USDC"
              />
            </View>
            <Callout
              testID="twap-price-bound-warning"
              tone="short"
              alert
              title={<Trans>Price bound termination</Trans>}
              className="mb-2"
            >
              <Trans>
                If mark price crosses this bound, the TWAP will terminate. The remaining size will
                be canceled and will not resume.
              </Trans>
            </Callout>
          </>
        )}
      </View>
    );
  }

  if (order.kind === "scale") {
    // Scale 的首末腿只认冻结的阶梯——它与最终 bulk 发出去的那 N 个子单同源
    // （同一个 computeScaleLadder），壳既不回显原始输入、也不按 mark/mid 重算（SIGLA-495）。
    const scale = order.ladder;
    return (
      <>
        <Row
          size="sm"
          testID="scale-confirm-order-count"
          label={t`Number of sub-orders`}
          value={scale === null ? DASH : String(scale.numberOfOrders)}
        />
        <Row
          size="sm"
          testID="scale-confirm-start"
          label={t`Start`}
          value={scale === null ? DASH : formatScaleLeg(market, scale.start)}
        />
        <Row
          size="sm"
          testID="scale-confirm-end"
          label={t`End`}
          value={scale === null ? DASH : formatScaleLeg(market, scale.end)}
        />
        <Row size="sm" label="Size Skew" value={order.sizeSkew} />
      </>
    );
  }

  if (order.kind === "trigger") {
    const executionPrice = market.formatOfficialPriceFormatted(order.executionPrice);
    const fillVal = order.isMarket
      ? i18n._(msg({ message: `≈ ${ph({ protectionPrice: executionPrice })} (protection price)` }))
      : executionPrice;
    return (
      <>
        <Row
          size="sm"
          label={t`Trigger price`}
          value={market.formatOfficialPriceFormatted(order.triggerPrice)}
          sub="USDC"
        />
        <Row
          size="sm"
          label={order.isMarket ? t`Market after trigger` : t`Limit price`}
          value={fillVal}
          sub="USDC"
        />
      </>
    );
  }

  if (order.kind === "limit") {
    return (
      <Row
        size="sm"
        label={t`Limit price`}
        value={market.formatOfficialPriceFormatted(order.price)}
        sub="USDC"
      />
    );
  }

  if (order.kind === "trailingStop") {
    // 触发后只有 Market 一种执行方式。回撤按用户填的单位原样印，不在确认页重算 wire。
    const retracement =
      order.retracement.kind === "percent"
        ? `${order.retracement.percent}%`
        : `${order.retracement.priceDelta} USDC`;
    return (
      <>
        <Row size="sm" testID="trailing-confirm-price" label={t`Price`} value={t`Market`} />
        <Row
          size="sm"
          testID="trailing-confirm-retracement"
          label={t`Retracement`}
          value={retracement}
        />
        <Row
          size="sm"
          testID="trailing-confirm-activation"
          label={t`Activation Price`}
          value={
            order.activationPrice === null
              ? t`Immediate`
              : market.formatOfficialPriceFormatted(order.activationPrice)
          }
          sub={order.activationPrice === null ? undefined : "USDC"}
        />
      </>
    );
  }

  // 普通市价：印预估成交参考价。保护价仍由提交层按滑点坍缩，不出现在确认页。
  return (
    <Row
      size="sm"
      label={t`Estimated fill price`}
      value={`≈ ${market.formatOfficialPriceFormatted(order.referencePrice)}`}
      sub="USDC"
    />
  );
}

/** 值状态 → 展示串：`notApplicable` 印 N/A，`unknown` 印 —。 */
function formatCell<T>(cell: FooterCell<T>, format: (value: T) => string): string {
  if (cell.kind === "value") return format(cell.value);
  return cell.kind === "notApplicable" ? "N/A" : DASH;
}

/** 预估滑点比率 → 百分比展示（四位小数；恰为零时印 `0%`，对齐官方与 web）。 */
function formatSlippage(ratio: BigNumber): string {
  return ratio.isZero() ? "0%" : `${withThousands(formatRatioPercent(ratio, 4))}%`;
}

export function ConfirmSheet({
  market,
  side,
  fields,
  verdict,
  confirmation,
  maxSlippageBps,
  isDontShowAgain,
  onDontShowAgainChange,
  isSubmitting,
  onConfirm,
  onClose,
}: {
  market: PerpMarket;
  side: OrderSide;
  fields: PerpsOrderTicketFields;
  verdict: PerpsSideVerdict;
  /** 点击提交时与最终 order intent 一同冻结的确认 view model（覆盖全部订单类型）。 */
  confirmation: OrderConfirmation;
  /** 用户在交易设置里定的上限（bps）——只对普通市价单生效，与盘口估算是两码事。 */
  maxSlippageBps: number;
  /** 「不再提示」当前值（＝共享 `confirmBeforeOrder` 的反面），与交易设置面同源双向同步。 */
  isDontShowAgain: boolean;
  onDontShowAgainChange: (next: boolean) => void;
  isSubmitting: boolean;
  onConfirm: () => void;
  /** 顶栏左侧关闭。下滑 / 遮罩仍由原生 sheet 取消，这条是显式出口。 */
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const buySide = isBuy(side);
  const draft = fields;
  const leverage = draft.leverage;
  const marginMode = draft.marginMode;
  const estimate = verdict.footer.orderEstimate ?? undefined;
  const tab = draft.tab;
  const isChase = confirmation.order.kind === "chase";
  const liquidation = verdict.footer.liquidationPrice;
  const liquidationDisplay = formatCell(liquidation, (price) =>
    market.formatOfficialPriceFormatted(price),
  );
  const feesInfo = feeRateInfoText(fields.feeRates?.takerRate, fields.feeRates?.makerRate, 3, i18n);
  // Scale 的数量以**逐腿舍回后的实际总量**为准（SIGLA-495），内核已定稿；逐腿合计补齐 lot 位印，
  // 其余类型印签署量原串（HL wire 口径，不补尾零），分隔符经数字门面（ADR-0168）。
  const size =
    confirmation.order.kind === "scale"
      ? market.formatSizeFormatted(confirmation.size)
      : withThousands(confirmation.size.toFixed());
  // 稿 L2418：TWAP / Scale 是「母单总量」，标签要说 Total size。
  const isTotalSize = confirmation.order.kind === "twap" || confirmation.order.kind === "scale";
  // 订单价值落 Size 行 sub（稿 L2420）；回落与「不可展示」都由内核定稿。
  const orderValueText =
    confirmation.orderValue === undefined
      ? undefined
      : `${formatOfficialQuote(confirmation.orderValue)} USDC`;
  const feeRateCaption = `${formatFeeRate(confirmation.fee.rate)} ${
    confirmation.fee.tier === "maker" ? t`maker` : t`taker`
  }`;
  const feeAmount = formatEstimatedFee(market, confirmation.fee.estimated);
  // 保证金变化的方向（纯呈现判读，算术仍在 MarginService 里）：负 = 这笔在释放保证金。
  const releasesMargin = estimate?.initialMarginDelta.isNegative() === true;
  const tifTag = confirmation.tif === null ? null : TIF_LABEL[confirmation.tif];
  const metricInfo = useSheetWith<TicketMetricInfo>();
  const openTicketMetricInfo = (title: string, description: string) => {
    void metricInfo.present({ title, description });
  };

  return (
    <View testID="order-confirm-sheet">
      {/* iOS 27 单页 sheet：标题居中，Cancel 在 leading，trailing 不放 Done（确认在底部按钮）。 */}
      <SheetHeader
        title={market.displayName}
        titleTestID="order-confirm-title"
        cancel={{
          label: t({ message: "Close", context: "dialog-action" }),
          onPress: onClose,
          testID: "order-confirm-close",
        }}
      />
      <View className="mb-3.5 flex-row flex-wrap gap-1.5">
        <Tag tone={buySide ? "up" : "down"}>{buySide ? t`Long` : t`Short`}</Tag>
        <Tag>{orderTypeLabels[tab]}</Tag>
        {/* GTC/IOC/ALO 会被签进订单，确认页不能一处都不出现。取冻结投影的 `tif`：
            限价 / Scale 是用户选的档；市价单 wire 恒 FrontendMarket，由类型 Tag「Market」表达，
            与 trigger / TWAP / chase 一样内核给 null ⇒ 不出。 */}
        {tifTag !== null && (
          <View testID="order-confirm-time-in-force">
            <Tag>{tifTag}</Tag>
          </View>
        )}
        <Tag>{`${leverage}× ${marginMode === "cross" ? t`Cross` : t`Isolated`}`}</Tag>
      </View>

      {/* 订单参数分区（稿 L2414-2542）：**平铺 dense 行**，不套卡——与下面的费用分区之间
          由一条 hairline 分界，「订单参数 / 成本」两段语义就靠它表达。 */}
      <View className="mb-3">
        <Row
          size="sm"
          label={isTotalSize ? t`Total size` : t`Size`}
          value={`${size} ${market.coin}`}
          // 稿 L2418-2421：订单价值是 Size 行的 sub，不单开一行、也不占标题右栏。
          sub={orderValueText}
          subTestID="order-confirm-order-value"
        />
        <TypeRows market={market} order={confirmation.order} />
        {/* 只减仓只在**为真**时出现（稿 L2512 同此口径：TWAP 段里 `reduce && <Row … "On">`）：
            「否」是默认值，印出来只是噪音；真开了才是必须复核的风险项。 */}
        {confirmation.reduceOnly && (
          <View testID="order-confirm-reduce-only">
            <Row size="sm" label={t`Reduce only`} value={t`Yes`} />
          </View>
        )}
        <Row
          size="sm"
          testID="order-confirm-margin"
          // 🔴 这一行的数是 `initialMarginDelta`＝**下单后净保证金 − 现有保证金**（MarginService）：
          // 加仓为正＝要占用；减仓 / 平仓为负＝会释放。一律印「所需保证金」会让减仓单显示
          // 「所需保证金 -3.68」——既说不通，又把释放说成占用。标签因此跟着符号走。
          label={releasesMargin ? t`Margin Released` : t`Margin Required`}
          value={estimate ? formatOfficialQuote(estimate.initialMarginDelta.abs()) : DASH}
          // 同页其余金额行都带计价币种，这一行原先是裸数字（设备验证发现）。
          sub={estimate ? "USDC" : undefined}
        />
        <Row
          size="sm"
          label={t`Est. Liquidation Price`}
          // 净仓为 0 / 无解 → 强平价不存在，印 `N/A`（官方口径）；`—` 留给「无数据」。
          // 稿 L2522 用默认前景色：这一行是参数不是警告，红色留给真正的风险块。
          value={liquidationDisplay}
          sub={liquidation.kind === "value" ? "USDC" : undefined}
          {...(liquidation.kind === "notApplicable"
            ? {
                infoHint: i18n._(LIQUIDATION_ABSENT_INFO),
                onLabelPress: () =>
                  openTicketMetricInfo(t`Est. Liquidation Price`, i18n._(LIQUIDATION_ABSENT_INFO)),
              }
            : {})}
        />
        {/* 滑点两行只对**立即执行的普通市价单**有意义（限价/条件单不吃当前盘口），对齐 web OrderFooter：
            `Est. slippage` = 当前盘口吃档估算（逐侧）；`Max slippage` = 用户设置的保护价上限（SIGLA-486）。
            两者语义不同，标签与取数各自独立，盘口估算绝不冒充用户上限。
            稿上没有这两行，但它们是市价单签名前唯一能看到「会被吃多少档」的地方，删掉是功能回退。 */}
        {tab === "market" && (
          <>
            <Row
              size="sm"
              label={t`Est. slippage`}
              value={formatCell(verdict.footer.slippage, formatSlippage)}
              infoHint={i18n._(SLIPPAGE_INFO)}
              onLabelPress={() => openTicketMetricInfo(t`Est. slippage`, i18n._(SLIPPAGE_INFO))}
            />
            <Row
              size="sm"
              label={t`Max slippage`}
              value={`${maxSlippageBpsToPercent(maxSlippageBps)}%`}
            />
          </>
        )}
        {/* 随单 TP/SL 子腿（SIGLA-497）：与父单同一次 `normalTpsl` 提交。稿 L2524-2541 把它们摆在
            强平价之后、费用分区之前，是「订单参数」这段的收尾。 */}
        <AttachedTpslConfirmRows market={market} legs={confirmation.attachedTpsl} />
      </View>

      {/* 费用分区（稿 L2543-2559）：hairline 隔开，值是**本单预估费用金额**，费率档降级成
          标签里的小字。只报费率回答不了「这笔要花多少钱」。 */}
      <View className="mb-3 border-t border-hair pt-2.5">
        <Row
          size="sm"
          testID="order-confirm-fee"
          label={
            <>
              {t`Fees`}
              <Text className="font-mono-medium text-label text-text-3">
                {"  "}
                {feeRateCaption}
              </Text>
            </>
          }
          value={feeAmount}
          tone="neutral"
          infoHint={feesInfo}
          onLabelPress={() => openTicketMetricInfo(t`Fees`, feesInfo)}
        />
      </View>

      {/* Crossing 激进限价的强制风险披露（SIGLA-492）：判据只认 order ticket 在请求确认那一刻冻结的
          confirmation 投影——3% 阈值、买卖方向、ALO 豁免与「无可用 BBO 则不提示」全在 domain calculator 里裁决，
          壳既不重读盘口也不复刻公式。提示自身不提供关闭 / 隐藏入口：只要确认页开着它就恒显示。
          （彻底关掉「下单前确认」会连整个确认页一起跳过——那是 confirmBeforeOrder 的语义，归 SIGLA-500，
          与 web 现状一致，不是本提示的可隐藏开关。） */}
      {confirmation.aggressiveLimitPriceSide && (
        <Callout
          testID="order-confirm-aggressive-limit-warning"
          tone="warning"
          alert
          title={
            confirmation.aggressiveLimitPriceSide === "ask" ? (
              <Trans>
                Warning: You are using a limit price that is 3% more aggressive than the best ask
                price.
              </Trans>
            ) : (
              <Trans>
                Warning: You are using a limit price that is 3% more aggressive than the best bid
                price.
              </Trans>
            )
          }
          className="mb-3"
        >
          <Trans>This order may fill immediately as a taker.</Trans>
        </Callout>
      )}

      {/* Chase 生命周期风险披露只出在确认页（下单面不再摊）——签名前最后一次看到
          「循环只活在本 App 前台、残留腿留在 Open Orders」。 */}
      {isChase && (
        <View className="mb-3">
          <ChaseLifecycleNote testID="chase-confirm-lifecycle-note" />
        </View>
      )}

      {/* 稿 L2602-2614：非 chase 档的常驻脚注。chase 已有自己的生命周期风险块，不再叠这一句。 */}
      {!isChase && (
        <Text className="mb-3 font-normal text-label leading-[18px] text-text-3">
          <Trans>No gas fees. The order confirms within seconds.</Trans>
        </Text>
      )}

      {/* 「不再提示」勾上即刻写共享设置（下一笔起生效）；本笔仍走完当前这次确认——
          run() 已经捕获了本次的确认判据，中途改设置不该偷偷改变正在进行的这笔。 */}
      <View className="mb-3.5">
        <OrderConfirmDontShowAgainRow
          isChecked={isDontShowAgain}
          onChange={onDontShowAgainChange}
        />
      </View>

      <Button
        testID="order-confirm-submit"
        variant={buySide ? "buy" : "sell"}
        size="large"
        full
        loading={isSubmitting}
        onPress={onConfirm}
      >
        {buySide ? (
          <Trans>Confirm Buy / Long · {leverage}×</Trans>
        ) : (
          <Trans>Confirm Sell / Short · {leverage}×</Trans>
        )}
      </Button>
      <TicketMetricInfoSheet sheet={metricInfo} />
    </View>
  );
}

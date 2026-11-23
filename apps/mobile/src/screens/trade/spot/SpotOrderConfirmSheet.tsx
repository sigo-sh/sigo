// 现货下单确认 sheet（SIGLA-594；ADR-0233 功能自持原生 sheet）—— 由现货下单表单声明，控制器来自
// `useOrderConfirmationSheet().confirmSheet`。**纯呈现**：要不要确认、门、in-flight、真提交全在成品写动作的
// `run()` 里；本 sheet 只把用户的「确认」回接给那个 run，并在确认后就地转 spinner。取消走顶栏关闭，
// 连同下滑 / 遮罩 / Android 返回键 / 让位 / 卸载，全部由 sheet 会话按取消结算。
//
// 版式与 perps 确认页同一套顶栏：币对居中，关闭在左，Buy / Sell 与类型标签在正文。
//
// 与 perps 的三处稿内差异，全部来自现货**没有**的东西：无杠杆 Tag、无保证金与强平价、
// 成本行叫 `Cost`（不是 `Margin`）。
//
// 整页只读**冻结的 `pending.confirmation`**（确认 view model，ADR-0107 Addendum B4）——按 kind 的
// 价格行、生效 TIF（市价＝Ioc / chase＝Alo）、真实总量与本单预估费用都在内核定稿，
// 壳既不回读 vars、不按 kind 反推 TIF，也不在渲染层乘 `orderValue × rate`。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { SpotPlaceOrderConfirmPayload } from "@sigla/spot";
import { feeRateInfoText } from "@sigla/trading-kernel/headless";

import { formatOfficialUsd, formatWireUsd } from "../../../platform/format/usd";
import { Button, Row, Sheet, SheetHeader, Tag, useSheetWith, type SubjectSheet } from "../../../ui";
import { ChaseLifecycleNote } from "../ChaseLifecycleNote";
import { OrderConfirmDontShowAgainRow, useDontShowOrderConfirmAgain } from "../DontShowAgainRow";
import { DASH, formatFeeRate } from "../feeRatePresentation";
import { useOrderTypeLabels } from "../orderTypeLabels";
import { TicketMetricInfoSheet, type TicketMetricInfo } from "../TicketRows";
import { TIF_LABEL } from "../tifPresentation";
import { formatTwapRuntime } from "../twapPresentation";
import type { OrderConfirmRequest } from "../useOrderConfirmationSheet";

type SpotOrderConfirmRequest = OrderConfirmRequest<SpotPlaceOrderConfirmPayload>;

export function SpotOrderConfirmSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<SpotOrderConfirmRequest, void>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="spot-order-confirm-native-sheet">
      {sheet.subject !== null && (
        <SpotOrderConfirmContent
          request={sheet.subject}
          onClose={() => sheet.controller.cancel()}
        />
      )}
    </Sheet>
  );
}

function SpotOrderConfirmContent({
  request,
  onClose,
}: {
  readonly request: SpotOrderConfirmRequest;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();
  const { pending } = request;
  // 市场取冻结载荷里的那一份：确认页说的就是这次提交尝试的市场。
  const market = pending.market;
  // body 每次呈现重新挂载（sheet 懒挂载），spinner 态不会带到下一次确认。
  const [submitting, setSubmitting] = useState(false);
  // 「不再提示」＝共享 `confirmBeforeOrder` 的反面（与 perps 确认页、交易设置面同源，取反收在共享 hook 里）；
  // 勾上即刻生效于下一笔，本笔仍走完当前确认。
  const { isDontShowAgain, setDontShowAgain } = useDontShowOrderConfirmAgain();
  // 费用释义叠放在确认页上（Done / 下拉回到确认页，确认页状态不丢）。
  const infoSheet = useSheetWith<TicketMetricInfo>();

  // 现货自 SIGLA-594 起五档全可提交，价格行按 kind 说自己的话——
  // 一律印「Limit price」会让市价 / Scale / TWAP / Chase 的确认页说谎。
  const confirmation = pending.confirmation;
  const order = confirmation.order;
  const isBuy = pending.side === "buy";
  const priceRow =
    order.kind === "limit"
      ? { label: t`Limit price`, value: market.formatOfficialPriceFormatted(order.price) }
      : order.kind === "market"
        ? {
            label: t`Est. price`,
            value: market.formatOfficialPriceFormatted(order.referencePrice),
          }
        : order.kind === "scale"
          ? {
              label: t`Price range`,
              value: `${market.formatOfficialPriceFormatted(order.startPrice)} → ${market.formatOfficialPriceFormatted(order.endPrice)}`,
            }
          : order.kind === "chase"
            ? { label: t`Price`, value: t`Chase`, unitless: true }
            : null;
  // TIF 取冻结投影：limit/scale 是用户选的档，market 恒 Ioc，chase 恒 Alo，TWAP 无母单 TIF。
  const tif = confirmation.tif;
  const fee = confirmation.fee;
  const feeRateCaption = `${formatFeeRate(fee.rate)} ${fee.tier === "maker" ? t`maker` : t`taker`}`;
  // 本页的金额一律走 `$` 前缀（成本行同口径），不再缀 USDC——两个单位叠起来是 `$0.01 USDC`。
  // 非零但不足一分印 `<$0.01`：舍入后同样是 `$0.00`，那和「零费用」不可区分。
  const feeAmount =
    fee.estimated === undefined
      ? DASH
      : fee.estimated.gt(0) && fee.estimated.lt("0.01")
        ? "<$0.01"
        : formatWireUsd(fee.estimated);
  const feesInfo = feeRateInfoText(fee.rates.takerRate, fee.rates.makerRate, 3, i18n);

  return (
    <View testID="spot-order-confirm-sheet" className="px-5">
      <SheetHeader
        title={market.displayName}
        titleTestID="spot-order-confirm-title"
        cancel={{
          label: t({ message: "Close", context: "dialog-action" }),
          onPress: onClose,
          testID: "spot-order-confirm-close",
        }}
      />
      <View className="mb-3.5 flex-row flex-wrap gap-1.5">
        <Tag tone={isBuy ? "up" : "down"}>{isBuy ? t`Buy` : t`Sell`}</Tag>
        <Tag>{orderTypeLabels[order.kind]}</Tag>
        {tif !== null && (
          <View testID="spot-order-confirm-time-in-force">
            <Tag>{TIF_LABEL[tif]}</Tag>
          </View>
        )}
      </View>

      {/* 订单参数分区（稿 L2414-2542）：平铺 dense 行，不套卡。 */}
      <View className="mb-3">
        <Row
          size="sm"
          label={order.kind === "twap" ? t`Total size` : t`Size`}
          value={`${market.formatSizeFormatted(confirmation.size)} ${market.baseDisplayName}`}
        />
        {priceRow !== null && (
          <Row
            size="sm"
            testID="spot-order-confirm-price"
            label={priceRow.label}
            value={priceRow.value}
            sub={priceRow.unitless === true ? undefined : market.quoteDisplayName}
          />
        )}
        {order.kind === "chase" && (
          <>
            <Row
              size="sm"
              testID="spot-order-confirm-max-distance"
              label={t`Maximum chase distance`}
              value={
                order.boundaryPrice === null
                  ? t`No limit`
                  : market.formatOfficialPriceFormatted(order.boundaryPrice)
              }
              sub={order.boundaryPrice === null ? undefined : market.quoteDisplayName}
            />
            {/* 稿 L2462：追价每条腿都是新的 ALO。 */}
            <Row size="sm" label={t`Execution`} value={t`Post only`} sub="ALO" />
          </>
        )}
        {/* Runtime 与 perps 确认 sheet 同一格式器（`Xd Yh Zm`）；Randomize 同 perps 只在开启时出。 */}
        {order.kind === "twap" && (
          <Row size="sm" label={t`Runtime`} value={formatTwapRuntime(order.minutes)} />
        )}
        {order.kind === "twap" && (
          <Row
            size="sm"
            label={t`Size per Suborder`}
            value={
              order.sizePerSuborder === null
                ? DASH
                : `~${market.formatApproxSize(order.sizePerSuborder)} ${market.baseDisplayName}`
            }
          />
        )}
        {order.kind === "twap" && order.trigger && (
          <Row
            size="sm"
            label={t`Trigger Price`}
            value={market.formatOfficialPriceFormatted(order.trigger.price)}
            sub={market.quoteDisplayName}
          />
        )}
        {order.kind === "twap" && order.priceBound && (
          <Row
            size="sm"
            label={order.priceBound.kind === "max" ? t`Max Price` : t`Min Price`}
            value={market.formatOfficialPriceFormatted(order.priceBound.value)}
            sub={market.quoteDisplayName}
          />
        )}
        {order.kind === "twap" && order.randomize && (
          <Row size="sm" label={t`Randomize`} value={t`On`} />
        )}
        {/* 稿 L2518：现货这一行叫 Cost（没有保证金概念）。 */}
        <Row
          size="sm"
          testID="spot-order-confirm-order-value"
          label={t`Cost`}
          value={formatOfficialUsd(confirmation.orderValue)}
        />
      </View>

      {/* 费用分区（稿 L2543-2559）：hairline 隔开，值是本单预估费用金额，费率档降成标签小字。 */}
      <View className="mb-3 border-t border-hair pt-2.5">
        <Row
          size="sm"
          testID="spot-order-confirm-fee"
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
          onLabelPress={() => void infoSheet.present({ title: t`Fees`, description: feesInfo })}
        />
      </View>
      <TicketMetricInfoSheet sheet={infoSheet} />

      {/* Chase 生命周期风险披露只出在确认页（下单面不再摊）——与 perps ConfirmSheet 同口径。 */}
      {order.kind === "chase" ? (
        <View className="mb-3">
          <ChaseLifecycleNote testID="spot-chase-confirm-lifecycle-note" />
        </View>
      ) : (
        <Text className="mb-3 font-normal text-label leading-[18px] text-text-3">
          <Trans>No gas fees. The order confirms within seconds.</Trans>
        </Text>
      )}

      <View className="mb-3.5">
        <OrderConfirmDontShowAgainRow
          isChecked={isDontShowAgain}
          onChange={setDontShowAgain}
          testID="spot-dont-show-again-checkbox"
        />
      </View>

      <Button
        loading={submitting}
        testID="spot-order-confirm-submit"
        variant={isBuy ? "buy" : "sell"}
        size="large"
        full
        onPress={() => {
          setSubmitting(true);
          request.confirm();
        }}
      >
        {isBuy ? <Trans>Confirm Buy</Trans> : <Trans>Confirm Sell</Trans>}
      </Button>
    </View>
  );
}

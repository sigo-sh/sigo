/**
 * `SpotOrderConfirmDialog` —— 现货下单确认弹窗。只读内核冻结的确认 view model（ADR-0107 Addendum B4）；
 * 壳按 `order.kind` 选行，不回读 vars，也不在渲染层现算费用。
 *
 * 与 perps `OrderConfirmDialog` 同一骨架 {@link OrderConfirmFrame}（SIGLA-1095，SIGLA-367 保留富摘要的裁决
 * 对两个市场一视同仁）：抬头「币对 + 方向 / 类型 / 生效 TIF」→ 参数行 → 费用段 → gas 脚注 → 方向化 CTA。
 * 与 perps 的差异全部来自现货**没有**的东西：无杠杆 Tag、无保证金与强平价、方向叫 Buy / Sell。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { SpotMarket, SpotOrderConfirmation, SpotOrderConfirmationOrder } from "@sigla/spot";

import type { WriteSurfaceState } from "@/account/components/account-activity/useWriteSurfaceLifecycle";

import {
  ChaseLifecycleNotice,
  ConfirmRow,
  ConfirmTag,
  ConfirmTifTag,
  OrderConfirmFrame,
} from "../OrderConfirmFrame";
import { TwapRuntimeLabel } from "../TwapRuntimeLabel";

const DASH = "--";

/** 抬头类型 Tag：只报订单类型本身，价格各自成行。 */
function OrderTypeLabel({ order }: { order: SpotOrderConfirmationOrder }): JSX.Element {
  if (order.kind === "limit") return <Trans>Limit</Trans>;
  if (order.kind === "scale") return <Trans>Scale</Trans>;
  if (order.kind === "twap") return <Trans>TWAP</Trans>;
  if (order.kind === "chase") return <Trans>Chase</Trans>;
  return <Trans context="order-type">Market</Trans>;
}

// 确认框里的价都是**会签掉的那个数**（已过 tick 闸），镜像门只补尾零 + 千分位。
function displayPrice(market: SpotMarket, price: string): string {
  return market.formatOfficialPriceFormattedForDisplay(price, price);
}

/** 订单类型专属参数行（夹在 Size 与 Order Value 之间）。 */
function TypeRows({
  order,
  market,
}: {
  order: SpotOrderConfirmationOrder;
  market: SpotMarket;
}): JSX.Element {
  const { t } = useLingui();
  const quote = market.quoteDisplayName;

  if (order.kind === "limit") {
    return (
      <ConfirmRow label={t`Limit Price`} value={displayPrice(market, order.price)} sub={quote} />
    );
  }

  if (order.kind === "market") {
    return <ConfirmRow label={t`Price`} value={t({ message: "Market", context: "order-type" })} />;
  }

  if (order.kind === "chase") {
    return (
      <>
        <ConfirmRow label={t`Price`} value={t`Chase`} />
        <ConfirmRow
          label={t`Max chase distance`}
          value={
            order.boundaryPrice === null ? t`No limit` : displayPrice(market, order.boundaryPrice)
          }
          sub={order.boundaryPrice === null ? undefined : quote}
        />
        {/* 追价每条腿都是新的 ALO，确认页把这件事明说。 */}
        <ConfirmRow label={t`Execution`} value={t`Post only`} sub="ALO" />
      </>
    );
  }

  if (order.kind === "twap") {
    return (
      <>
        <ConfirmRow label={t`Runtime`} value={<TwapRuntimeLabel totalMinutes={order.minutes} />} />
        <ConfirmRow
          label={t`Size per Suborder`}
          value={
            order.sizePerSuborder === null
              ? DASH
              : `~${market.formatApproxSize(order.sizePerSuborder)} ${market.baseDisplayName}`
          }
        />
        {order.trigger && (
          <ConfirmRow
            label={t`Trigger Price`}
            value={displayPrice(market, order.trigger.price)}
            sub={quote}
          />
        )}
        {order.priceBound && (
          <ConfirmRow
            label={order.priceBound.kind === "max" ? t`Max Price` : t`Min Price`}
            value={displayPrice(market, order.priceBound.value)}
            sub={quote}
          />
        )}
        {order.randomize && <ConfirmRow label={t`Randomize`} value={t`On`} />}
      </>
    );
  }

  return (
    <>
      <ConfirmRow label={t`Number of Orders`} value={order.totalOrders} />
      <ConfirmRow
        label={t`Start Price`}
        value={displayPrice(market, order.startPrice)}
        sub={quote}
      />
      <ConfirmRow label={t`End Price`} value={displayPrice(market, order.endPrice)} sub={quote} />
      <ConfirmRow label={t`Size Skew`} value={order.sizeSkew} />
    </>
  );
}

export function SpotOrderConfirmDialog({
  confirmation,
  state,
  onConfirm,
  onVerified,
  onOpenChange,
}: {
  /** 本次尝试冻结的确认 view model；null = 弹窗关闭。 */
  readonly confirmation: SpotOrderConfirmation | null;
  readonly state: WriteSurfaceState;
  readonly onConfirm: () => void;
  /** verify 态用户确认「我已核实」（ADR-0204）。 */
  readonly onVerified: () => void;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const { t } = useLingui();
  const isBuy = confirmation?.side === "buy";
  const market = confirmation?.market;

  return (
    <OrderConfirmFrame
      open={confirmation !== null}
      testIdPrefix="spot-order"
      state={state}
      side={isBuy ? "buy" : "sell"}
      title={market?.displayName}
      tags={
        confirmation !== null && (
          <>
            <ConfirmTag tone={isBuy ? "long" : "short"}>{isBuy ? t`Buy` : t`Sell`}</ConfirmTag>
            <ConfirmTag>
              <OrderTypeLabel order={confirmation.order} />
            </ConfirmTag>
            {/* 生效 TIF 由内核定稿：limit / scale 用户选的档，市价恒 IOC，chase 恒 ALO，TWAP 无母单 TIF。 */}
            <ConfirmTifTag tif={confirmation.tif} />
          </>
        )
      }
      fee={confirmation?.fee}
      feeQuote={market?.quoteDisplayName}
      // 与 SpotOrderFooter 同 4 位：卖单含 builder fee 的 0.1200% 两处逐位一致。
      feeRateDigits={4}
      notices={confirmation?.order.kind === "chase" && <ChaseLifecycleNotice />}
      unknownDescription={
        <Trans>Do not submit this order again. Check open orders or order history first.</Trans>
      }
      onConfirm={onConfirm}
      onVerified={onVerified}
      onOpenChange={onOpenChange}
    >
      {confirmation !== null && market !== undefined && (
        <>
          <ConfirmRow
            label={
              confirmation.order.kind === "twap" || confirmation.order.kind === "scale" ? (
                <Trans>Total Size</Trans>
              ) : (
                <Trans context="order-quantity">Size</Trans>
              )
            }
            value={`${market.formatSizeFormatted(confirmation.size)} ${market.baseDisplayName}`}
            testId="spot-order-confirm-size"
          />
          <TypeRows order={confirmation.order} market={market} />
          <ConfirmRow
            label={t`Order Value`}
            value={
              confirmation.orderValue === undefined
                ? DASH
                : formatOfficialQuote(confirmation.orderValue)
            }
            sub={confirmation.orderValue === undefined ? undefined : market.quoteDisplayName}
            testId="spot-order-confirm-order-value"
          />
        </>
      )}
    </OrderConfirmFrame>
  );
}

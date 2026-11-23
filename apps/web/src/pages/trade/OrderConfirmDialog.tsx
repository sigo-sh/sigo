/**
 * `OrderConfirmDialog` —— 下单确认弹窗（含「不再提示」全局开关）。只格式化内核定稿的 `OrderConfirmation`。
 *
 * 布局对齐稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/order-confirm-modal.jsx`（18c16eed1），与 mobile
 * `ConfirmSheet` 逐行同构：抬头「币对 + 方向 / 类型 / TIF / 杠杆×模式 Tag」→ 参数段 dense 行 →
 * 分割线 → 费用段（值是**本单预估金额**，费率档降为标签小字）→ 脚注 / 不再提示 / 方向化 CTA。
 * 稿的几何（420px / 18px 圆角）不搬，走 uikit Dialog 原语默认值；排版按 jojo 稿（Trade.dc.html:880-925）
 * 全 12px / 400、数字不走等宽；色彩全走语义 token。
 *
 * 骨架（费用段 / gas 脚注 / 不再提示 / CTA / 结果未知告警）与 spot 共用 {@link OrderConfirmFrame}（SIGLA-1095），
 * 这里只拼 perps 自己的抬头 Tag 与参数行。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  OrderConfirmation,
  OrderConfirmationAttachedLeg,
  OrderConfirmationOrder,
  PerpMarket,
  PerpsPlaceOrderConfirmPayload,
  ScaleSuborder,
  TrailingRetracement,
} from "@sigla/perps";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { FooterCell } from "@sigla/trading-kernel";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";

import type { WriteSurfaceState } from "@/account/components/account-activity/useWriteSurfaceLifecycle";

import {
  ChaseLifecycleNotice,
  ConfirmTifTag,
  OrderConfirmFrame,
  ConfirmRow as Row,
  ConfirmTag as Tag,
} from "./OrderConfirmFrame";
import { TwapRuntimeLabel } from "./TwapRuntimeLabel";

const DASH = "--";
const QUOTE = "USDC";

interface OrderConfirmDialogProps {
  /** 本次尝试冻结的确认 view model；null = 弹窗关闭。 */
  readonly confirmation: OrderConfirmation | null;
  readonly market: PerpMarket;
  readonly onConfirm: () => void;
  /** verify 态用户确认「我已核实」（ADR-0204）。 */
  readonly onVerified: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly state: WriteSurfaceState;
  /** 本次尝试冻结的强平价值状态（内核定稿）；缺席 = 无票据（图表快捷下单）。 */
  readonly liquidationPrice?: FooterCell<BigNumber> | undefined;
  /**
   * 点击时冻结的票据（`PerpsPlaceOrderConfirmPayload` 的 fields / verdict）：杠杆 / 模式 / 保证金变化由此读。
   * 图表快捷下单没有票据 ⇒ 缺席：抬头少「杠杆 × 模式」Tag、不出 Margin 行。
   */
  readonly ticket?: Pick<PerpsPlaceOrderConfirmPayload, "fields" | "verdict"> | null | undefined;
  readonly portalContainer?: HTMLElement | null | undefined;
}

/** 抬头类型 Tag：只报订单类型本身，价格各自成行（稿把「怎么买」和「买多少钱」分开）。 */
function orderTypeLabel(order: OrderConfirmationOrder): ReactNode {
  if (order.kind === "chase") return <Trans>Chase</Trans>;
  if (order.kind === "limit") return <Trans>Limit</Trans>;
  if (order.kind === "twap") return <Trans>TWAP</Trans>;
  if (order.kind === "scale") return <Trans>Scale</Trans>;
  if (order.kind === "trailingStop") return <Trans>Trailing Stop</Trans>;
  if (order.kind === "trigger") {
    if (order.tpsl === "sl") {
      return order.isMarket ? (
        <Trans context="order-confirmation-type">Stop Market</Trans>
      ) : (
        <Trans context="order-confirmation-type">Stop Limit</Trans>
      );
    }
    return order.isMarket ? (
      <Trans context="order-confirmation-type">Take Profit Market</Trans>
    ) : (
      <Trans context="order-confirmation-type">Take Profit Limit</Trans>
    );
  }
  return <Trans context="order-type">Market</Trans>;
}

/** 回撤展示：`%` 档印百分号、`USDC` 档印 USDC 后缀（与表单单位下拉同口径）。 */
function retracementText(retracement: TrailingRetracement): string {
  return retracement.kind === "percent"
    ? `${retracement.percent}%`
    : `${retracement.priceDelta} ${QUOTE}`;
}

function liquidationPriceText(market: PerpMarket, cell: FooterCell<BigNumber> | undefined): string {
  if (cell === undefined || cell.kind === "unknown") return DASH;
  if (cell.kind === "notApplicable") return "N/A";
  return market.formatOfficialPriceFormatted(cell.value);
}

// 确认框里的价都是**会签掉的那个数**：limit 价已过 assessOrderDraft 的 isValidPriceTick 闸、
// scale 腿价由 scaleLadder 量化——进到这里恒为合法 tick，镜像门只补尾零 + 千分位、不再做方向决策。
function scaleLegText(market: PerpMarket, leg: ScaleSuborder): string {
  const size = market.formatSizeFormatted(leg.size);
  const price = market.formatOfficialPriceFormattedForDisplay(leg.price, leg.price);
  return `${size} ${market.coin} @ ${price} ${QUOTE}`;
}

function displayPrice(market: PerpMarket, price: string): string {
  return market.formatOfficialPriceFormattedForDisplay(price, price);
}

/** 随单 TP/SL 子腿一行文本：`≥ 2,200 · Market`——方向 / 执行方式都由内核投影裁决，这里只格式化。 */
function attachedLegText(
  market: PerpMarket,
  leg: OrderConfirmationAttachedLeg,
  marketLabel: string,
  limitLabel: string,
): string {
  const condition = `${leg.triggerAbove ? "≥" : "≤"} ${displayPrice(market, leg.triggerPrice)}`;
  const execution =
    leg.limitPrice === null ? marketLabel : `${limitLabel} ${displayPrice(market, leg.limitPrice)}`;
  return `${condition} · ${execution}`;
}

function AggressiveLimitPriceWarning({ side }: { side: "bid" | "ask" }): JSX.Element {
  return (
    <p role="alert" className="text-warning text-label">
      {side === "ask" ? (
        <Trans>
          Warning: You are using a limit price that is 3% more aggressive than the best ask price.
        </Trans>
      ) : (
        <Trans>
          Warning: You are using a limit price that is 3% more aggressive than the best bid price.
        </Trans>
      )}
    </p>
  );
}

/** 订单类型专属参数行（夹在 Size 与 Reduce Only / Margin 之间）——只读冻结的确认 view model。 */
function TypeRows({
  order,
  market,
}: {
  order: OrderConfirmationOrder;
  market: PerpMarket;
}): JSX.Element {
  const { t } = useLingui();
  const marketLabel = t({ message: "Market", context: "order-type" });

  if (order.kind === "chase") {
    return (
      <>
        <Row label={t`Price`} value={t`Chase`} />
        <Row
          label={t`Max chase distance`}
          value={
            order.boundaryPrice === null ? t`No limit` : displayPrice(market, order.boundaryPrice)
          }
          sub={order.boundaryPrice === null ? undefined : QUOTE}
        />
        {/* 稿 L228：追价每条腿都是新的 ALO，确认页把这件事明说。 */}
        <Row label={t`Execution`} value={t`Post only`} sub="ALO" />
      </>
    );
  }

  if (order.kind === "limit") {
    return <Row label={t`Limit Price`} value={displayPrice(market, order.price)} sub={QUOTE} />;
  }

  if (order.kind === "market") {
    return <Row label={t`Price`} value={marketLabel} />;
  }

  if (order.kind === "trigger") {
    return (
      <>
        <Row
          label={t`Trigger Price`}
          value={`${order.triggerAbove ? "≥" : "≤"} ${displayPrice(market, order.triggerPrice)}`}
          sub={QUOTE}
        />
        {order.isMarket ? (
          <Row label={t`Price`} value={marketLabel} />
        ) : (
          <Row
            label={t`Limit Price`}
            value={displayPrice(market, order.executionPrice)}
            sub={QUOTE}
          />
        )}
      </>
    );
  }

  if (order.kind === "trailingStop") {
    return (
      <>
        {/* trailing 触发后只有 Market 一种执行方式（无 Trailing Stop Limit）。 */}
        <Row label={t`Price`} value={marketLabel} />
        <Row label={t`Retracement`} value={retracementText(order.retracement)} />
        <Row
          label={t`Activation Price`}
          value={
            order.activationPrice === null
              ? t`Immediate`
              : displayPrice(market, order.activationPrice)
          }
          sub={order.activationPrice === null ? undefined : QUOTE}
        />
      </>
    );
  }

  if (order.kind === "twap") {
    return (
      <>
        <Row label={t`Runtime`} value={<TwapRuntimeLabel totalMinutes={order.minutes} />} />
        <Row
          label={t`Size per Suborder`}
          value={
            order.sizePerSuborder === null
              ? DASH
              : `~${market.formatApproxSize(order.sizePerSuborder)} ${market.coin}`
          }
        />
        {order.trigger && (
          <Row
            label={t`Trigger Price`}
            value={displayPrice(market, order.trigger.price)}
            sub={QUOTE}
          />
        )}
        {order.priceBound && (
          <Row
            label={order.priceBound.kind === "max" ? t`Max Price` : t`Min Price`}
            value={displayPrice(market, order.priceBound.value)}
            sub={QUOTE}
          />
        )}
        {order.randomize && <Row label={t`Randomize`} value={t`On`} />}
      </>
    );
  }

  // scale：首末腿只认冻结的阶梯——它与最终 bulk 发出去的那 N 个子单同源。
  const scale = order.ladder;
  return (
    <>
      <Row
        label={t`Number of Orders`}
        value={scale === null ? DASH : String(scale.numberOfOrders)}
      />
      <Row label={t`Start`} value={scale === null ? DASH : scaleLegText(market, scale.start)} />
      <Row label={t`End`} value={scale === null ? DASH : scaleLegText(market, scale.end)} />
    </>
  );
}

export function OrderConfirmDialog({
  confirmation,
  market,
  onConfirm,
  onVerified,
  onOpenChange,
  state,
  liquidationPrice,
  ticket,
  portalContainer,
}: OrderConfirmDialogProps): JSX.Element {
  const { t } = useLingui();
  const isBuy = confirmation?.side === "buy";
  const orderValue =
    confirmation?.orderValue === undefined
      ? undefined
      : `${formatOfficialQuote(confirmation.orderValue)} ${QUOTE}`;
  const marginDelta = ticket?.verdict.footer.orderEstimate?.initialMarginDelta;
  const liquidation = liquidationPriceText(market, liquidationPrice);
  const marketLabel = t({ message: "Market", context: "order-type" });

  return (
    <OrderConfirmFrame
      open={confirmation !== null}
      testIdPrefix="order"
      state={state}
      side={isBuy ? "buy" : "sell"}
      title={market.displayName}
      tags={
        confirmation !== null && (
          <>
            <Tag tone={isBuy ? "long" : "short"}>
              {isBuy ? <Trans>Long</Trans> : <Trans>Short</Trans>}
            </Tag>
            <Tag>{orderTypeLabel(confirmation.order)}</Tag>
            {/* 稿的抬头没有 TIF，这里保留一枚是因为删了 TIF 行——用户选的 GTC/IOC/ALO 会被签进
                订单，确认页不能一处都不出现（与 mobile 同一决策）。市价单 wire 恒 FrontendMarket，
                由类型 Tag「Market」表达，内核给 null 不出。 */}
            <ConfirmTifTag tif={confirmation.tif} />
            {ticket && (
              <Tag>
                {ticket.fields.leverage}×{" "}
                {ticket.fields.marginMode === "cross" ? t`Cross` : t`Isolated`}
              </Tag>
            )}
          </>
        )
      }
      fee={confirmation?.fee}
      feeQuote={QUOTE}
      feeRateDigits={3}
      notices={
        <>
          {confirmation?.order.kind === "chase" && <ChaseLifecycleNotice />}
          {confirmation?.aggressiveLimitPriceSide && (
            <AggressiveLimitPriceWarning side={confirmation.aggressiveLimitPriceSide} />
          )}
          {confirmation?.order.kind === "twap" && confirmation.order.priceBound && (
            <Alert variant="destructive" data-testid="twap-price-bound-warning">
              <AlertTitle>
                <Trans>Price bound termination</Trans>
              </AlertTitle>
              <AlertDescription>
                <Trans>
                  If mark price crosses this bound, the TWAP will terminate. The remaining size will
                  be canceled and will not resume.
                </Trans>
              </AlertDescription>
            </Alert>
          )}
        </>
      }
      unknownDescription={
        <Trans>
          Do not submit this order again. Check open orders, order history, positions, or TWAP
          status first.
        </Trans>
      }
      onConfirm={onConfirm}
      onVerified={onVerified}
      onOpenChange={onOpenChange}
      portalContainer={portalContainer}
    >
      {confirmation !== null && (
        <>
          <Row
            label={
              confirmation.order.kind === "twap" || confirmation.order.kind === "scale" ? (
                <Trans>Total Size</Trans>
              ) : (
                <Trans context="order-quantity">Size</Trans>
              )
            }
            value={`${market.formatSizeFormatted(confirmation.size)} ${market.coin}`}
            sub={orderValue}
            testId="order-confirm-size"
          />
          <TypeRows order={confirmation.order} market={market} />
          {/* 只减仓只在**为真**时出现：「否」是默认值，印出来只是噪音。 */}
          {confirmation.reduceOnly && <Row label={t`Reduce Only`} value={t`Yes`} />}
          {marginDelta !== undefined && (
            <Row
              // 数是 initialMarginDelta：加仓为正 = 要占用，减仓 / 平仓为负 = 会释放，标签跟符号走。
              label={marginDelta.isNegative() ? t`Margin Released` : t`Margin Required`}
              value={formatOfficialQuote(marginDelta.abs())}
              sub={QUOTE}
              testId="order-confirm-margin"
            />
          )}
          <Row
            label={t`Est. Liquidation Price`}
            value={liquidation}
            sub={liquidationPrice?.kind === "value" ? QUOTE : undefined}
          />
          {confirmation.attachedTpsl.map((leg) => (
            <Row
              key={leg.kind}
              label={leg.kind === "tp" ? t`Take Profit` : t`Stop Loss`}
              value={attachedLegText(market, leg, marketLabel, t`Limit`)}
              valueClassName={leg.kind === "tp" ? "text-long" : "text-short"}
              testId={`order-confirm-attached-${leg.kind}`}
            />
          ))}
        </>
      )}
    </OrderConfirmFrame>
  );
}

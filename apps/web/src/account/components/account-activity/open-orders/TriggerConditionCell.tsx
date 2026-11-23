/**
 * 挂单表 perps 行的「Trigger Conditions」格。
 *
 * trailing stop 挂单的「触发条件」展示，逐字对齐官方两态（testnet 实测）：
 * 未激活「激活: {activationPrice} / 回撤: {pct}%」，已激活「触发: {triggerPrice} / 回撤: {pct}%」
 * ——已激活态用 `order.triggerPrice`（HL 实时算好的触发价），不是解析串里的 best 追踪价，
 * 两者数值不同；已激活态整段文字带虚线下划线，hover 弹 tooltip 出 best（官方原文「最佳记录
 * 价格：$2,453.7」，含全角冒号）。未激活态没有 best（HL 回 "best waiting"），故无 tooltip。
 * 非 trailing stop 或解析不上（HL 改了文案格式）兜底原串直出，不强行本地化。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { Order, PerpMarket } from "@sigla/perps";
import type { Numeric } from "@sigla/shared-kernel";
import { Tooltip, TooltipProvider } from "@sigla/uikit/ui/tooltip";

export function TriggerConditionCell({
  order: o,
  market: m,
}: {
  readonly order: Order;
  readonly market: PerpMarket;
}): JSX.Element {
  // 订单自带的权威价：各自按自身量级定长，不依赖 mid（SIGLA-1239）。
  const formatPrice = (value: Numeric): string =>
    m.formatOfficialPriceFormattedForDisplay(value, value);
  const parsed = o.trailingStopTriggerCondition;
  if (!parsed) return <>{o.triggerCondition}</>;
  const pct = parsed.retracementPercent.toFixed();
  if (parsed.state === "pending") {
    return (
      <Trans context="trailing-stop-condition">
        Activate: {formatPrice(parsed.activationPrice)} / Retracement: {pct}%
      </Trans>
    );
  }
  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip
        delayDuration={0}
        content={
          <Trans context="trailing-stop-condition">
            Best recorded price: ${formatPrice(parsed.bestPrice)}
          </Trans>
        }
      >
        {/* 字号/字重原样继承单元格——不借 Button（它自带 font-medium + size 档，会把字体撑大），
            纯 hover 触发，鼠标专用（HL 官方这颗 tooltip 本身也只认鼠标，无键盘可达路径）。 */}
        <span
          data-testid="order-trigger-active"
          className="cursor-help underline decoration-dashed underline-offset-2"
        >
          <Trans context="trailing-stop-condition">
            Trigger: {formatPrice(o.triggerPrice)} / Retracement: {pct}%
          </Trans>
        </span>
      </Tooltip>
    </TooltipProvider>
  );
}

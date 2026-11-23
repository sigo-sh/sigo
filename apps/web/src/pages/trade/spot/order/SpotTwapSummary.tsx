/**
 * `SpotTwapSummary` —— 现货票据 ↔ 共享 `TwapScheduleSummary` 的绑定件（TWAP 模式下替代 SpotOrderFooter）。
 *
 * 与 perps 同一个 footer：Runtime / Size per Suborder / Fees 三行，全部来自 `assessSpotOrderDraft`
 * 已派生的 `twapSchedule`（kernel `computeTwapSchedule`，与提交用的 `m` 同源）；非法时长照常显示（官方同口径）。
 * 子单量是客户端 estimate，带 `~` 前缀、走 `formatApproxSize`（四舍五入，官方同口径）。
 * Fees 印 spot taker / maker 费率档（四位小数）。
 */
import type { JSX } from "react";

import type { SpotMarket, SpotOrderConfirmationFeeRates } from "@sigla/spot";
import type { TwapSchedule } from "@sigla/trading-kernel";

import { TwapScheduleSummary } from "../../TwapScheduleSummary";
import { formatSpotFeeRatePair } from "./spotFeeRate";

export function SpotTwapSummary({
  feeRates,
  market,
  schedule,
}: {
  /** 票据发布的本单适用费率（TWAP 无 builder fee，即 HL 现货费率原值）。 */
  readonly feeRates: SpotOrderConfirmationFeeRates | undefined;
  readonly market: SpotMarket;
  readonly schedule: TwapSchedule | null;
}): JSX.Element {
  return (
    <div className="border-border/50 border-t pt-3">
      <TwapScheduleSummary
        totalMinutes={schedule?.totalMinutes ?? 0}
        sizePerSuborder={`~${market.formatApproxSize(schedule?.sizePerSuborder ?? "0")} ${market.baseDisplayName}`}
        fees={formatSpotFeeRatePair(feeRates ?? {})}
      />
    </div>
  );
}

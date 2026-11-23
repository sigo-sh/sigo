/**
 * `PerpsTwapSummary` —— perps 票据 ↔ 共享 `TwapScheduleSummary` 的绑定件（TWAP 模式下替代 OrderFooter）。
 *
 * 只读投影并用 `PerpMarket.format*` 格式化，不自裸算业务派生；调度公式在 kernel `computeTwapSchedule`。
 * 每子单量是客户端 estimate，带 `~` 前缀、走 `formatApproxSize`。费率档与官方同印四位小数。
 */
import type { JSX } from "react";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { formatFeeRatePercent } from "@sigla/trading-kernel";

import { usePerpsOrderTicketContext } from "../../../PerpsOrderTicketContext";
import { TwapScheduleSummary } from "../../../TwapScheduleSummary";

/** 费率展示小数位：官方下单区印 `0.0450% / 0.0150%`。 */
const FEE_RATE_DIGITS = 4;

export function PerpsTwapSummary({ market }: { market: PerpMarket }): JSX.Element {
  const { ticket } = usePerpsOrderTicketContext();
  const fields = useOrderTicketSelection(ticket, (view) => ({
    twapPreview: view.fields.twapPreview,
    feeRates: view.fields.feeRates,
  }));
  const schedule = fields.twapPreview?.schedule;
  const feeRates = fields.feeRates;

  return (
    <TwapScheduleSummary
      totalMinutes={schedule?.totalMinutes ?? 0}
      sizePerSuborder={`~${market.formatApproxSize(schedule?.sizePerSuborder ?? "0")} ${market.coin}`}
      fees={
        feeRates === undefined
          ? null
          : `${formatFeeRatePercent(feeRates.takerRate, FEE_RATE_DIGITS)} / ${formatFeeRatePercent(feeRates.makerRate, FEE_RATE_DIGITS)}`
      }
    />
  );
}

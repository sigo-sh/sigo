import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

export function SlippageInfoText(): JSX.Element {
  return <Trans>Average execution price compared to mid price based on current order book</Trans>;
}

/**
 * Size Skew 释义（perps 与 spot 两个 Scale 面共用，故住区块根）。
 * 官方没有这条 tooltip——公式语义只在 `.scratch/scale-order/SKEW-SPIKE.md` 的 testnet 实测里，
 * 界面上无处可查，故 Sigla 自己补。
 */
export function SizeSkewInfoText(): JSX.Element {
  return (
    <Trans>
      Size ratio of the last order to the first order, interpolated linearly in between. 1.0 = every
      order the same size; 2.0 = the last order is twice the first.
    </Trans>
  );
}

export function LiquidationAbsentInfoText(): JSX.Element {
  return (
    <Trans>
      Position risk is low, so there is no liquidation price for the time being. Note that
      increasing the position or reducing the margin will increase the risk.
    </Trans>
  );
}

export function OrderFeeExplanation({
  takerFee,
  makerFee,
  makerIsRebate,
}: {
  readonly takerFee: string;
  readonly makerFee: string;
  readonly makerIsRebate: boolean;
}): JSX.Element {
  return (
    <>
      <Trans>Taker orders pay a {takerFee} fee.</Trans>{" "}
      {makerIsRebate ? (
        <Trans>Maker orders receive a {makerFee} rebate.</Trans>
      ) : (
        <Trans>Maker orders pay a {makerFee} fee.</Trans>
      )}
    </>
  );
}

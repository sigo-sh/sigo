// 行情详情屏底部吸底 CTA（mobile-chart）—— 对照 mockup：Buy/Long（绿）· Sell/Short（红）。
// 本屏只读看盘、不嵌下单：点击 = 预设方向（各 context 的 preset hook 写共享 draft）+ 跳 Trade tab（调用方装配）。
// 现货无多空语义，两颗只印 Buy / Sell（同 ADR-0117：能力差异照实表达，不套 perps 措辞）。
import { useLingui } from "@lingui/react/macro";

import { BottomActionBar, Button } from "../../../ui";
import type { ChartMarketKind } from "./chartMarket";

export function ChartActionBar({
  kind,
  onBuy,
  onSell,
}: {
  readonly kind: ChartMarketKind;
  readonly onBuy: () => void;
  readonly onSell: () => void;
}) {
  const { t } = useLingui();
  return (
    <BottomActionBar>
      <Button variant="buy" size="large" onPress={onBuy}>
        {kind === "spot" ? t`Buy` : t`Buy / Long`}
      </Button>
      <Button variant="sell" size="large" onPress={onSell}>
        {kind === "spot" ? t`Sell` : t`Sell / Short`}
      </Button>
    </BottomActionBar>
  );
}

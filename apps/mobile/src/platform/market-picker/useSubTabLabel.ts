// 子类键 → 文案：子类 tab 行与混排视图副行（`TradFi · Stocks` / `Outcome · Economics`）共用一张词表。
import { useLingui } from "@lingui/react/macro";

export function useSubTabLabel(): (value: string) => string {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    all: t`All`,
    ai: t`AI`,
    defi: t`DeFi`,
    gaming: t`Gaming`,
    layer1: t`Layer 1`,
    layer2: t`Layer 2`,
    meme: t`Meme`,
    stocks: t`Stocks`,
    indices: t`Indices`,
    commodities: t`Commodities`,
    fx: t`FX`,
    preipo: t`Pre-IPO`,
    economics: t`Economics`,
    sports: t`Sports`,
    crypto: t`Crypto`,
    tradfi: t`TradFi`,
    other: t`Other`,
  };
  // Spot 计价币子类是数据原值（USDC / USDT0 …），词表里没有就原样显示。
  return (value) => labels[value] ?? value;
}

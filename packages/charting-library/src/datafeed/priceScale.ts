/** 展示小数位 → TradingView `pricescale`。 */
export function toPriceScale(priceDecimals: number): number {
  return 10 ** priceDecimals;
}

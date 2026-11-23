/**
 * TradingView 价格轴 / 仓位线标签的价格 formatter——两壳共用（web widget 与 mobile WebView 宿主）。
 *
 * 分隔符走 kernel 数字格式门面（ADR-0168）：每次 format 现读 `withThousands`，切档后同一
 * formatter 下一帧即按新分隔符出数。mobile WebView 是独立 JS 环境，宿主须先在 WebView 内
 * 把档位写进该环境的 `numberFormatConfig`。
 */
import BigNumber from "bignumber.js";

import { hlPriceScaleDecimals, safeBN, withThousands } from "@sigla/shared-kernel";

import type { CustomFormatters } from "../index";
import type { CandleLibrarySymbolInfo } from "./types";

export const CUSTOM_FORMATTERS: CustomFormatters = {
  // vendor v27 的仓位线 / 挂单线（`LineToolTrading._createFormatter`）只传 symbolInfo，
  // minTick 实为 undefined（与 d.ts 两参签名不符，SIGLA-955）——按 "default" 语义取 pricescale。
  priceFormatterFactory: (
    symbolInfo: CandleLibrarySymbolInfo | null,
    minTick: string | undefined = "default",
  ) => {
    const [priceScaleText, , fractionalText] = minTick.split(",");
    if (fractionalText === "true" || symbolInfo?.fractional === true) return null;

    const priceScale = minTick === "default" ? symbolInfo?.pricescale : Number(priceScaleText);
    if (priceScale === undefined || !Number.isInteger(priceScale) || priceScale < 1) return null;

    const priceDecimals = Math.log10(priceScale);
    if (!Number.isInteger(priceDecimals)) return null;

    // TV 给的是 JS number，先进 BigNumber 定点再交门面，不做浮点格式化。
    return {
      format: (price, signPositive) => {
        const bn = safeBN(price);
        const decimals = symbolInfo?.marketKind
          ? hlPriceScaleDecimals(bn, 0, symbolInfo.marketKind)
          : priceDecimals;
        const formattedPrice = withThousands(
          symbolInfo?.marketKind
            ? bn.toFixed(decimals, BigNumber.ROUND_HALF_UP)
            : bn.toFixed(decimals),
        );
        return signPositive && price > 0 ? `+${formattedPrice}` : formattedPrice;
      },
    };
  },
};

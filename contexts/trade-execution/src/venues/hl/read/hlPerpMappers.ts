import { hlDecimal, ratioToPct, toUsd } from "@sigla/agent-tooling";
import {
  calcInitialMargin,
  calcLiquidationDistance,
  calcReturnOnEquity,
  calcUnrealizedPnL,
  type AccountSummary,
} from "@sigla/perps/server";

import type { HlAccountPosition } from "../tools/hlAccount";

// perp 主 DEX 的实体 → 输出行映射（`HlReadService` 的纯函数部分）。只挑字段、落精度；派生值全来自 perps 的 domain 公式
//（与 App 同一份）。

/** 持仓表同口径（`MarginService.viewForPosition`）：名义价值按 mark、ROE = 未实现 ÷ 按入场价的初始保证金。 */
export function positionRow(
  position: AccountSummary["positions"][number],
  markPx: string | undefined,
): HlAccountPosition {
  const unrealizedPnL =
    markPx === undefined
      ? undefined
      : calcUnrealizedPnL({
          signedSize: position.signedSize,
          entryPrice: position.entryPrice,
          markPrice: markPx,
        });
  const roe =
    unrealizedPnL === undefined
      ? undefined
      : calcReturnOnEquity({
          unrealizedPnL,
          initialMargin: calcInitialMargin({
            absSize: position.absSize,
            price: position.entryPrice,
            leverage: position.leverage,
          }),
        });
  const distance =
    markPx === undefined
      ? undefined
      : calcLiquidationDistance({ markPx, liquidationPx: position.liquidationPrice });
  return {
    coin: position.coin,
    side: position.isLong ? "long" : "short",
    size: hlDecimal(position.absSize),
    entryPx: hlDecimal(position.entryPrice),
    markPx: markPx === undefined ? null : hlDecimal(markPx),
    notionalUsd: markPx === undefined ? null : toUsd(position.notionalAt(markPx)),
    unrealizedPnlUsd: unrealizedPnL === undefined ? null : toUsd(unrealizedPnL),
    roePct: roe === undefined ? null : ratioToPct(roe),
    leverage: position.leverage,
    marginMode: position.marginMode,
    marginUsedUsd: toUsd(position.marginUsed),
    liquidationPx: position.liquidationPrice === null ? null : hlDecimal(position.liquidationPrice),
    liqDistancePct: distance === undefined ? null : ratioToPct(distance),
    // HL `cumFunding` 正 = 已付；取负成用户盈亏口径（正 = 已收）
    fundingPnlSinceOpenUsd: toUsd(position.cumFunding.sinceOpen.negated()),
  };
}

/** 先精确匹配（HL coin 大小写敏感，如 `kPEPE`），再按不区分大小写唯一匹配；HIP-3（`dex:COIN`）不在主 DEX。 */
export function resolveCoin(ctxs: ReadonlyMap<string, unknown>, requested: string): string | null {
  const wanted = requested.trim().replace(/-PERP$/i, "");
  if (ctxs.has(wanted)) return wanted;
  const matches = [...ctxs.keys()].filter((coin) => coin.toLowerCase() === wanted.toLowerCase());
  return matches.length === 1 ? matches[0]! : null;
}

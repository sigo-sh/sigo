import BigNumber from "bignumber.js";

import { formatSignedPercent, safeBNNullable, withThousands } from "@sigla/shared-kernel";

import type { SpotBalance } from "../../domain/entities/SpotBalance";
import type { SpotMarket } from "../../domain/entities/SpotMarket";

export type SpotShareTone = "profit" | "loss";

export interface SpotShareSnapshotInput {
  readonly balance: SpotBalance;
  readonly market: SpotMarket;
  readonly markPrice: string | null | undefined;
}

/** 点击分享入口时冻结的 spot 展示投影；`null` 表示当前数据不足以形成真实卡面。 */
export interface SpotShareSnapshot {
  readonly kind: "spot";
  /** base token 显示名（Spot Token Display Name）：卡面头像兜底字母 / 图片文件名。 */
  readonly coin: string;
  readonly tokenId: string;
  readonly displayName: string;
  readonly badgeText: "SPOT";
  readonly roeText: string;
  readonly tone: SpotShareTone;
  readonly entryPriceText: string;
  readonly markPriceText: string;
}

export function buildSpotShareSnapshot(input: SpotShareSnapshotInput): SpotShareSnapshot | null {
  const { balance, market } = input;
  const markPrice = safeBNNullable(input.markPrice);
  if (
    !balance.hasMeaningfulPnl ||
    balance.token !== market.tokenIdx ||
    !balance.total.isGreaterThan(0) ||
    !balance.entryNtl.isGreaterThan(0) ||
    markPrice === null ||
    !markPrice.isFinite() ||
    !markPrice.isGreaterThan(0)
  ) {
    return null;
  }

  const roe = balance.roe(balance.total.multipliedBy(markPrice));
  if (roe === null || !roe.isFinite()) return null;

  const entryPrice = balance.entryNtl.dividedBy(balance.total);
  const roundedEntryPrice = entryPrice.decimalPlaces(
    market.priceScaleDecimals(markPrice),
    BigNumber.ROUND_HALF_UP,
  );
  try {
    return {
      kind: "spot",
      coin: balance.displayName,
      tokenId: market.tokenId,
      displayName: market.displayName,
      badgeText: "SPOT",
      roeText: `${withThousands(formatSignedPercent(roe, 1))}%`,
      tone: roe.isNegative() ? "loss" : "profit",
      entryPriceText: market.formatOfficialPriceFormattedForDisplay(roundedEntryPrice, markPrice),
      markPriceText: market.formatOfficialPriceFormattedForDisplay(markPrice, markPrice),
    };
  } catch {
    return null;
  }
}

export interface SpotShareSnapshotsInput {
  readonly balances: ReadonlyArray<SpotBalance>;
  /** 按 balance 取 USDC 估值价（`useSpotValuationPx` 的形状）。 */
  readonly markPxFor: (balance: SpotBalance) => string | null;
  /** 拓扑反查（`SpotTokenDirectory` 结构性满足）：分享卡按 BASE/USDC 市场做精度格式化。 */
  readonly tokens: { readonly usdcMarketFor: (token: number) => SpotMarket | undefined };
}

/**
 * 每条余额的分享卡投影（键 = 余额实体）；无 BASE/USDC 市场或数据不足以成卡的余额不在表里。
 */
export function spotShareSnapshotsOf({
  balances,
  markPxFor,
  tokens,
}: SpotShareSnapshotsInput): ReadonlyMap<SpotBalance, SpotShareSnapshot> {
  const snapshots = new Map<SpotBalance, SpotShareSnapshot>();
  for (const balance of balances) {
    const market = tokens.usdcMarketFor(balance.token);
    if (!market) continue;
    const snapshot = buildSpotShareSnapshot({ balance, market, markPrice: markPxFor(balance) });
    if (snapshot !== null) snapshots.set(balance, snapshot);
  }
  return snapshots;
}

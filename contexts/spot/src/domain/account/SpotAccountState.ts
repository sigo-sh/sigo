import BigNumber from "bignumber.js";

import { spotTokenDisplayName, type Network } from "@sigla/shared-kernel/server";

import { SpotBalance, type SpotBalanceFields } from "../entities/SpotBalance";

export interface SpotAccountStateFields {
  readonly balances: ReadonlyArray<SpotBalanceFields>;
  readonly portfolioMarginRatio?: string;
  readonly tokenToPortfolioBorrowRatio: ReadonlyArray<readonly [number, string]>;
}

export interface SpotLendingSupplyMetadataFields {
  readonly token: number;
  readonly oraclePx: string;
  readonly ltv: string;
}

export interface SpotLendingSupplyMetadata {
  readonly token: number;
  readonly oraclePx: BigNumber;
  readonly ltv: BigNumber;
}

function validNonNegativeBigNumber(value: string): BigNumber | undefined {
  const parsed = new BigNumber(value);
  return parsed.isFinite() && parsed.isGreaterThanOrEqualTo(0) ? parsed : undefined;
}

function validLtv(value: string): BigNumber | undefined {
  const parsed = validNonNegativeBigNumber(value);
  return parsed?.isLessThanOrEqualTo(1) ? parsed : undefined;
}

export class SpotAccountState {
  /**
   * 展示集合：剔除 `total=0 且 hold=0` 的 dust（官方前端 Balances 同样只列非零行）。
   * WS `spotState` 会下发用户历史持有过的全部 token（testnet 实测 21 条里 18 条是 dust），
   * 不过滤会凭空冒出十几行零余额（SIGLA-702）。
   */
  readonly balances: ReadonlyArray<SpotBalance>;
  /** 含 dust 的完整集合：按 token index 反查的路径（USDC token / 可用额 / 到账确认）不能丢行。 */
  private readonly allBalances: ReadonlyArray<SpotBalance>;
  readonly portfolioMarginRatio: BigNumber | undefined;
  readonly portfolioBorrowRatios: ReadonlyMap<number, BigNumber>;
  readonly usdcToken: number | undefined;

  /** `network` 只用于派生余额行的 Spot Token Display Name（ADR-0167）。 */
  constructor(fields: SpotAccountStateFields, network: Network) {
    this.allBalances = fields.balances.map(
      (balance) =>
        new SpotBalance({
          ...balance,
          displayName: spotTokenDisplayName(network, balance.token, balance.coin),
        }),
    );
    this.balances = this.allBalances.filter(
      (balance) => !(balance.total.isZero() && balance.hold.isZero()),
    );
    this.portfolioMarginRatio =
      fields.portfolioMarginRatio === undefined
        ? undefined
        : validNonNegativeBigNumber(fields.portfolioMarginRatio);
    this.portfolioBorrowRatios = new Map(
      fields.tokenToPortfolioBorrowRatio.flatMap(([token, ratio]) => {
        const parsed = validNonNegativeBigNumber(ratio);
        return parsed === undefined ? [] : [[token, parsed] as const];
      }),
    );
    this.usdcToken = fields.balances.find((balance) => balance.coin === "USDC")?.token;
  }

  /** 按 token index 反查余额行（含 dust）；未持有过该 token 才是 null。 */
  balanceOf(tokenIndex: number): SpotBalance | null {
    return this.allBalances.find((balance) => balance.token === tokenIndex) ?? null;
  }

  availableBalance(tokenIndex: number): BigNumber | null {
    return this.balanceOf(tokenIndex)?.available ?? null;
  }

  /** spot 侧可动用额（官方 `z5` 口径）；与 `availableBalance` 的差别见 SpotBalance 注释。 */
  spotAvailableBalance(tokenIndex: number): BigNumber | null {
    return this.balanceOf(tokenIndex)?.spotAvailable ?? null;
  }
}

export function decodeSpotLendingSupplyMetadata(
  fields: ReadonlyArray<SpotLendingSupplyMetadataFields>,
): ReadonlyArray<SpotLendingSupplyMetadata> | undefined {
  const supplies: SpotLendingSupplyMetadata[] = [];
  for (const supply of fields) {
    const oraclePx = validNonNegativeBigNumber(supply.oraclePx);
    const ltv = validLtv(supply.ltv);
    if (oraclePx === undefined || ltv === undefined) return undefined;
    supplies.push({ token: supply.token, oraclePx, ltv });
  }
  return supplies;
}

import type {
  SpotAccountStateFields,
  SpotLendingSupplyMetadataFields,
} from "../../domain/account/SpotAccountState";
import type { SpotEarnSummaryAccountStateFields } from "../../domain/calculators/SpotEarnBalanceCalculator";

interface RawSpotBalance {
  readonly coin: string;
  readonly token?: number;
  readonly total: string;
  readonly hold: string;
  readonly spotHold?: string;
  readonly entryNtl: string;
  readonly supplied?: string;
  readonly borrowed?: string;
}

interface RawSpotAccountState {
  readonly balances: ReadonlyArray<RawSpotBalance>;
  readonly portfolioMarginRatio?: string;
  readonly tokenToPortfolioBorrowRatio?: ReadonlyArray<readonly [number, string]>;
  readonly tokenToAvailableAfterMaintenance?: ReadonlyArray<readonly [number, string]>;
}

interface RawLendingReserve {
  readonly oraclePx: string;
  readonly ltv: string;
}

interface RawLendingTokenState {
  readonly borrow: {
    readonly basis: string;
    readonly value: string;
  };
  readonly supply: {
    readonly value: string;
  };
}

interface RawLendingAccountState {
  readonly tokenToState: ReadonlyArray<readonly [number, RawLendingTokenState]>;
  readonly healthFactor: string | null;
}

export function mapSpotAccountState(state: RawSpotAccountState): SpotAccountStateFields {
  // PM 顶层按 token index 下发，就地并进余额行（非 PM 不下发 ⇒ 行上缺省）。
  const availableAfterMaintenance = new Map(state.tokenToAvailableAfterMaintenance ?? []);
  return {
    balances: state.balances.flatMap((balance) => {
      if (balance.token === undefined) return [];
      const afterMaintenance = availableAfterMaintenance.get(balance.token);
      return [
        {
          coin: balance.coin,
          token: balance.token,
          total: balance.total,
          hold: balance.hold,
          ...(balance.spotHold === undefined ? {} : { spotHold: balance.spotHold }),
          entryNtl: balance.entryNtl,
          ...(balance.supplied === undefined ? {} : { supplied: balance.supplied }),
          ...(balance.borrowed === undefined ? {} : { borrowed: balance.borrowed }),
          ...(afterMaintenance === undefined
            ? {}
            : { availableAfterMaintenance: afterMaintenance }),
        },
      ];
    }),
    ...(state.portfolioMarginRatio === undefined
      ? {}
      : { portfolioMarginRatio: state.portfolioMarginRatio }),
    tokenToPortfolioBorrowRatio: state.tokenToPortfolioBorrowRatio ?? [],
  };
}

export function mapLendingSupplyMetadata(
  reserves: ReadonlyArray<readonly [number, RawLendingReserve]>,
): ReadonlyArray<SpotLendingSupplyMetadataFields> {
  return reserves.map(([token, reserve]) => ({
    token,
    oraclePx: reserve.oraclePx,
    ltv: reserve.ltv,
  }));
}

export function mapLendingAccountState(
  state: RawLendingAccountState,
): SpotEarnSummaryAccountStateFields {
  return {
    supplies: state.tokenToState.map(([token, tokenState]) => ({
      token,
      supplyValue: tokenState.supply.value,
    })),
    borrows: state.tokenToState.map(([token, tokenState]) => ({
      token,
      basis: tokenState.borrow.basis,
      value: tokenState.borrow.value,
    })),
    healthFactor: state.healthFactor,
  };
}

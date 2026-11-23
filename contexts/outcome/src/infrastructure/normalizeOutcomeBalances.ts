import type { OutcomeBalanceFields } from "../domain/entities/OutcomeBalance";
import { parseOutcomeBalanceToken } from "../domain/value-objects/OutcomeSide";

interface OutcomeBalanceWire {
  readonly coin: string;
  readonly token?: number;
  readonly total: string;
  readonly hold: string;
  readonly entryNtl?: string;
}

/** HTTP 与 WS 共用的 spot balance ACL；outcome token identity 来自 `+<tokenId>` coin。 */
export function normalizeOutcomeBalances(
  balances: ReadonlyArray<OutcomeBalanceWire>,
): ReadonlyArray<OutcomeBalanceFields> {
  return balances.flatMap((balance): ReadonlyArray<OutcomeBalanceFields> => {
    const token = balance.token ?? parseOutcomeBalanceToken(balance.coin);
    if (token === null) return [];
    return [
      {
        coin: balance.coin,
        token,
        total: balance.total,
        hold: balance.hold,
        ...(balance.entryNtl !== undefined ? { entryNotional: balance.entryNtl } : {}),
      },
    ];
  });
}

/**
 * 测试替身：把「按余额行取」的旧式 lambda 适配成 `SpotBalanceTokenLookup` 的「按 token index 取」。
 *
 * 生产侧交给视图的是 `SpotTokenDirectory`（真索引）；用例只关心某个 token 反查出什么，
 * 不必为此造一整份 spot meta 快照。
 */
import type { SpotBalance, SpotMarket, SpotTokenMetadata } from "@sigla/spot";

import type { SpotBalanceTokenLookup } from "./BalancesView";

export interface BalanceLookupSpec {
  readonly weiDecimals?: (balance: SpotBalance) => number | null;
  readonly contract?: (balance: SpotBalance) => string | null;
  readonly hasUsdcMarket?: (balance: SpotBalance) => boolean;
  readonly metadata?: (balance: SpotBalance) => SpotTokenMetadata | null;
  readonly usdcMarket?: (balance: SpotBalance) => SpotMarket | undefined;
}

function minimalMetadata(token: number, balance: SpotBalance | undefined): SpotTokenMetadata {
  return {
    name: balance?.coin ?? "",
    displayName: balance?.coin ?? "",
    index: token,
    tokenId: "",
    szDecimals: 0,
    weiDecimals: 0,
    evmContract: null,
    isHyperEvmNative: false,
  };
}

export function tokenLookupFor(
  balances: ReadonlyArray<SpotBalance>,
  spec: BalanceLookupSpec = {},
): SpotBalanceTokenLookup {
  const byToken = new Map(balances.map((balance) => [balance.token, balance]));
  const read = <T>(token: number, of: ((balance: SpotBalance) => T) | undefined): T | undefined => {
    const balance = byToken.get(token);
    return balance === undefined || of === undefined ? undefined : of(balance);
  };
  return {
    weiDecimalsFor: (token) => read(token, spec.weiDecimals) ?? undefined,
    tokenFor: (token) => {
      const metadata = read(token, spec.metadata) ?? undefined;
      const tokenId = read(token, spec.contract) ?? undefined;
      if (tokenId === undefined) return metadata;
      // 只给了 Contract 的用例：补一份最小元数据承载 tokenId（Contract 列只读这一个字段）。
      return { ...(metadata ?? minimalMetadata(token, byToken.get(token))), tokenId };
    },
    usdcMarketFor: (token) => read(token, spec.usdcMarket),
    hasUsdcMarket: (token) => read(token, spec.hasUsdcMarket) ?? false,
  };
}

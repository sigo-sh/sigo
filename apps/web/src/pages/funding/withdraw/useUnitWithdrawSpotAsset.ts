/**
 * useUnitWithdrawSpotAsset — Unit 提现要发送的 HyperCore spot token 装配（SIGLA-876 AC3）。
 *
 * 解析与余额就绪态口径归 `@sigla/funds/shell` 的 `resolveUnitWithdrawSpotAssetState`（两壳共用）：按
 * capability 当前网络 wrapped token 的 **tokenId** 匹配实时 spot 元数据（SIGLA-924），余额快照未就绪
 * 时不许把 0 当余额（SIGLA-891）。funds 不依赖 spot，本 hook 只接 `@sigla/spot` 的两条读。
 */
import type { UnitCoreToken, UnitWithdrawSpotAssetState } from "@sigla/funds";
import { resolveUnitWithdrawSpotAssetState } from "@sigla/funds/shell";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotBalanceList, useSpotMarkets } from "@sigla/spot";

export function useUnitWithdrawSpotAsset(
  coreToken: UnitCoreToken | null,
  address: Address | undefined,
  demand: MarketDataDemand,
): UnitWithdrawSpotAssetState {
  const { tokens } = useSpotMarkets(demand);
  const balanceRead = useSpotBalanceList(address, demand);
  return resolveUnitWithdrawSpotAssetState(coreToken, tokens, balanceRead, address !== undefined);
}

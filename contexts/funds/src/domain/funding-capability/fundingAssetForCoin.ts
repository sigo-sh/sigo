/**
 * fundingAssetForCoin — 交易页当前币 → 充提 Asset 选择的显示符号（SIGLA-887，ADR-0147 决策 1）。
 *
 * 交易页的「当前币」有两种命名：perp coin（`BTC`）与 capability 的显示符号同名；spot 的 base
 * token 名是 HyperCore 上的 wrapped token（Unit 铸造的 `UBTC`），与显示符号不同。反查只走
 * manifest 已批准的**当前网络** wrapped token 名（两网命名不同：BTC 在 testnet 叫 `UNIT`，SIGLA-924），
 * 不另持一份映射表；查不到就原样返回，是否可充提由 capability 投影判定（不支持时壳回落 USDC）。
 * 这里按名字反查只做显示符号映射，不进 wire——上 wire 的身份恒按 tokenId 解析。
 */
import type { Network } from "@sigla/shared-kernel";

import {
  FUNDING_CAPABILITY_MANIFEST,
  type FundingCapabilityManifestEntry,
} from "./fundingCapabilityManifest";

export function fundingAssetForCoin(
  coin: string,
  network: Network,
  manifest: readonly FundingCapabilityManifestEntry[] = FUNDING_CAPABILITY_MANIFEST,
): string {
  return manifest.find((entry) => entry.coreTokens?.[network].name === coin)?.asset ?? coin;
}

import type { Network } from "@sigla/shared-kernel";

const STATS_BASE_URL = "https://stats-data.hyperliquid.xyz";

export function leaderboardStatsDataUrl(
  network: Network,
  resource: "leaderboard" | "vaults",
): string {
  const pathNetwork = network === "mainnet" ? "Mainnet" : "Testnet";
  return `${STATS_BASE_URL}/${pathNetwork}/${resource}`;
}

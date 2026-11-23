import { classifyMarket } from "@sigla/shared-kernel/server";

/** 主 perp DEX 的 coin：perp 语法且不带 HIP-3 的 `dex:` 前缀（HL 主 DEX 名为空串）。 */
export function isMainDexPerpCoin(coin: string): boolean {
  return classifyMarket(coin) === "perp" && !coin.includes(":");
}

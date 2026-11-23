/**
 * 资产的 Contract 身份（对齐 HL 官方 Balances「Contract」列）：结算 token USDC 为 `native`，
 * 其余为 spot 发布的 `tokenId`（`spotMeta.tokens[i].tokenId`，**不是** `evmContract.address`——
 * HYPE 的后者是零地址）；spot meta 未收录该 token 时为 `unknown`（壳印占位，不臆造）。
 * `0x{前4}...{后4}` 缩写与 `Native` 文案归壳。
 */
export type PortfolioAssetContract =
  | { readonly kind: "native" }
  | { readonly kind: "token"; readonly tokenId: string }
  | { readonly kind: "unknown" };

/** HL spot 结算 token（USDC）恒占 token index 0（`spotMeta.tokens[0]`），官方 Contract 列不给它 tokenId。 */
export const SETTLEMENT_TOKEN_INDEX = 0;

/** 余额行的 Contract 身份：结算 token 为 native，其余取 spot `tokenId`，查不到（或为空）为 unknown。 */
export function resolvePortfolioAssetContract(
  token: number,
  tokenIdFor: (token: number) => string | undefined,
): PortfolioAssetContract {
  if (token === SETTLEMENT_TOKEN_INDEX) return { kind: "native" };
  const tokenId = tokenIdFor(token);
  return tokenId === undefined || tokenId === "" ? { kind: "unknown" } : { kind: "token", tokenId };
}

/** Balances「Contract」列身份，与 `tokens` 逐项对齐。 */
export function resolvePortfolioAssetContracts(
  tokens: ReadonlyArray<number>,
  tokenIdFor: (token: number) => string | undefined,
): ReadonlyArray<PortfolioAssetContract> {
  return tokens.map((token) => resolvePortfolioAssetContract(token, tokenIdFor));
}

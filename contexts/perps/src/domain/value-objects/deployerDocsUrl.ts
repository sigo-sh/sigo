/** 官方 mainnet 公开前端的部署者 Docs 表；取证时间与 bundle hash 见 SIGLA-1195/FINDINGS.md。 */
const DEPLOYER_DOCS = new Map([
  ["xyz", "https://docs.trade.xyz/consolidated-resources/specification-index"],
  ["mkts", "https://docs.markets.xyz"],
  ["io", "https://docs.entropy.io/"],
  ["para", "https://docs.paragon.trade/"],
]);

/** 未登记部署者按产品约定提供搜索链接，不生成空 href。 */
export function deployerDocsUrl(dex: string): string {
  return DEPLOYER_DOCS.get(dex) ?? `https://www.google.com/search?q=${encodeURIComponent(dex)}`;
}

/** 市场未解析（null / undefined）⇒ undefined；拿到 dex 串一律给链接（未收录的部署方回退搜索）。 */
export function deployerDocsUrlOf(dex: string | null | undefined): string | undefined {
  return dex === null || dex === undefined ? undefined : deployerDocsUrl(dex);
}

/** HL 官方 Terms of Use（HIP-3 / HIP-4 disclaimer 共用；官方弹窗链到自家 `/terms`）。 */
export const HL_TERMS_OF_USE_URL = "https://app.hyperliquid.xyz/terms";

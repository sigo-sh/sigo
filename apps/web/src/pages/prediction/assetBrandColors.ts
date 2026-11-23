/**
 * assetBrandColors — 币 / 链的**品牌色**表，喂给 `CoinDisc` 的彩色圆盘。
 *
 * 🔴 **为什么这里可以出现写死的 hex（ADR-0061 的 sanctioned 扩展路径，不是漏网）**：
 * 品牌色是**外部世界的事实**（USDC 就是那个蓝、Solana 就是那对紫绿），**不是本产品的主题 token**——
 * 它不该随 light/dark 主题变、也不该去 `theme.css` 里找一个语义槽安置。ADR-0061 的规矩是
 * 「token/组件优先于像素、**缺件走扩展而非写死**」；这里的扩展形态就是**一个具名常量模块**：
 * 集中一处、可枚举、可审计，而不是散在 JSX 里的 `bg-[#2775CA]`。
 *
 * **为什么不用真 logo**：`/supported-assets` **不返回任何 logo URL**，本仓也无币种图标系统 ⇒
 * 「纯色圆盘 + 首字母」是唯一诚实的形态（设计稿的 `<Coin>` 本来就是这个，不是降级）。
 *
 * **未命中即回退中性底色**（`null`），由 `CoinDisc` 用语义 token 渲——13 条链 137 个币会随上游变，
 * 这张表**注定不完备**，所以它的正确形态是「高频命中 + 优雅回退」，不是「必须列全」。
 */

/** 一个品牌色档：底色 + 该底色上该用深字还是浅字（黄/浅色底用深字，否则读不出）。 */
export interface BrandDisc {
  readonly bg: string;
  readonly ink: "light" | "dark";
}

/**
 * key = **大写后的 symbol 或链名**（查表前统一 `toUpperCase()`，免得 `cbBTC` / `USDC.e` 这类
 * 大小写混排各写一遍）。
 */
const BRAND_DISCS: Readonly<Record<string, BrandDisc>> = {
  // —— 稳定币 ——
  USDC: { bg: "#2775CA", ink: "light" },
  "USDC.E": { bg: "#2775CA", ink: "light" },
  USDT: { bg: "#26A17B", ink: "light" },
  DAI: { bg: "#F5AC37", ink: "dark" },
  BUSD: { bg: "#F0B90B", ink: "dark" },
  PYUSD: { bg: "#0070BA", ink: "light" },
  // —— 主流资产 ——
  BTC: { bg: "#F7931A", ink: "dark" },
  WBTC: { bg: "#F7931A", ink: "dark" },
  CBBTC: { bg: "#0052FF", ink: "light" },
  ETH: { bg: "#627EEA", ink: "light" },
  WETH: { bg: "#627EEA", ink: "light" },
  SOL: { bg: "#9945FF", ink: "light" },
  BNB: { bg: "#F0B90B", ink: "dark" },
  TRX: { bg: "#EF0027", ink: "light" },
  XRP: { bg: "#23292F", ink: "light" },
  DOGE: { bg: "#C2A633", ink: "dark" },
  LTC: { bg: "#345D9D", ink: "light" },
  ADA: { bg: "#0033AD", ink: "light" },
  AVAX: { bg: "#E84142", ink: "light" },
  LINK: { bg: "#2A5ADA", ink: "light" },
  UNI: { bg: "#FF007A", ink: "light" },
  AAVE: { bg: "#B6509E", ink: "light" },
  PEPE: { bg: "#3D8130", ink: "light" },
  SHIB: { bg: "#F00500", ink: "light" },
  HYPE: { bg: "#97FCE4", ink: "dark" },
  POL: { bg: "#8247E5", ink: "light" },
  MATIC: { bg: "#8247E5", ink: "light" },
  ARB: { bg: "#28A0F0", ink: "light" },
  OP: { bg: "#FF0420", ink: "light" },
  MON: { bg: "#836EF9", ink: "light" },
  // —— 链名（与币各占一档：Ethereum 链 ≠ ETH 币，虽然色相同）——
  ETHEREUM: { bg: "#627EEA", ink: "light" },
  POLYGON: { bg: "#8247E5", ink: "light" },
  BASE: { bg: "#0052FF", ink: "light" },
  ARBITRUM: { bg: "#28A0F0", ink: "light" },
  OPTIMISM: { bg: "#FF0420", ink: "light" },
  BSC: { bg: "#F0B90B", ink: "dark" },
  SOLANA: { bg: "#9945FF", ink: "light" },
  TRON: { bg: "#EF0027", ink: "light" },
  BITCOIN: { bg: "#F7931A", ink: "dark" },
  INK: { bg: "#7132F5", ink: "light" },
  MONAD: { bg: "#836EF9", ink: "light" },
  HYPEREVM: { bg: "#97FCE4", ink: "dark" },
  ROBINHOOD: { bg: "#CCFF00", ink: "dark" },
};

/** 查一个币 symbol / 链名的品牌色；未收录返回 `null`（调用方回退中性底色）。 */
export function brandDiscOf(key: string): BrandDisc | null {
  return BRAND_DISCS[key.toUpperCase()] ?? null;
}

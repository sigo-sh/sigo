/**
 * Perp 资产类别（ADR-0142 §3，CONTEXT.md「Perp 资产类别」）。
 *
 * - validator 主 dex 的 perp 恒为 `crypto`，子类查 {@link CRYPTO_SUBCLASS_ROSTER}。
 * - HIP-3 perp 由 HL annotation 的 category 推导（`perpCategories` / `perpConciseAnnotations`，
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories）。
 *   category 是 deployer 自填文本：协议只限长度（≤ 15），不限枚举、不审核
 *   （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-3-deployer-actions），
 *   所以只做白名单投影；语义存疑（如 ETF 标成 stocks）也不人工纠正。
 */
import {
  CRYPTO_SUB_CLASSES,
  CRYPTO_SUBCLASS_ROSTER,
  type CryptoSubClass,
} from "./cryptoSubClassRoster";

export const TRADFI_SUB_CLASSES = ["stocks", "indices", "commodities", "fx", "preipo"] as const;

export type TradfiSubClass = (typeof TRADFI_SUB_CLASSES)[number];

export type PerpAssetClass =
  | {
      readonly assetClass: "crypto";
      /** 可多属；HIP-3 的 crypto 资产与名单外的主 dex 币为空数组（只进 Crypto · All）。 */
      readonly subClasses: ReadonlyArray<CryptoSubClass>;
    }
  | { readonly assetClass: "tradfi"; readonly subClass: TradfiSubClass };

/**
 * deployer 拼写变体 → 规范值。新变体只追加到这里（ADR-0142 后果）。
 * 实测 mainnet `para:AAOI` 标成 `stock`，官方前端因此漏掉了它。
 */
const HIP3_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  stock: "stocks",
};

const TRADFI_SUB_CLASS_SET: ReadonlySet<string> = new Set(TRADFI_SUB_CLASSES);

function isTradfiSubClass(value: string): value is TradfiSubClass {
  return TRADFI_SUB_CLASS_SET.has(value);
}

/**
 * HIP-3 annotation category 的归一化：trim + lowercase → 别名表 → 五类白名单 → `crypto` 分流 → 其余 `null`。
 */
export function normalizeHip3Category(raw: string | undefined): TradfiSubClass | "crypto" | null {
  if (raw === undefined) return null;
  const lowered = raw.trim().toLowerCase();
  const canonical = HIP3_CATEGORY_ALIASES[lowered] ?? lowered;
  if (isTradfiSubClass(canonical)) return canonical;
  if (canonical === "crypto") return "crypto";
  return null;
}

const CRYPTO_SUB_CLASSES_BY_COIN: ReadonlyMap<string, ReadonlyArray<CryptoSubClass>> = (() => {
  const byCoin = new Map<string, CryptoSubClass[]>();
  for (const subClass of CRYPTO_SUB_CLASSES) {
    for (const coin of CRYPTO_SUBCLASS_ROSTER[subClass]) {
      const list = byCoin.get(coin);
      if (list) list.push(subClass);
      else byCoin.set(coin, [subClass]);
    }
  }
  return byCoin;
})();

const NO_SUB_CLASSES: ReadonlyArray<CryptoSubClass> = [];

/**
 * 推导一个 perp 的资产类别；`null` = 无类别（只进 All 和搜索）。
 *
 * @param category 该 coin 的 annotation category 原值（`perpCategories` 里查不到即 `undefined`）。
 *   主 dex 不看它：validator 主 dex 没有 annotation，结构上即 crypto。
 */
export function derivePerpAssetClass(
  market: { readonly coin: string; readonly perpDex: string | null },
  category: string | undefined,
): PerpAssetClass | null {
  if (market.perpDex === null) {
    return {
      assetClass: "crypto",
      subClasses: CRYPTO_SUB_CLASSES_BY_COIN.get(market.coin) ?? NO_SUB_CLASSES,
    };
  }
  const normalized = normalizeHip3Category(category);
  if (normalized === null) return null;
  if (normalized === "crypto") return { assetClass: "crypto", subClasses: NO_SUB_CLASSES };
  return { assetClass: "tradfi", subClass: normalized };
}

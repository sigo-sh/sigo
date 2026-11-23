/**
 * 交易定位串（Trade Locator）语法 —— `/trade/<splat>`、mobile deeplink、通知 coin 的 URL 层语法（ADR-0180）。
 *
 * 只做语法判别 / 归一，不查任何 universe；「定位串是否对应活市场」归 owning context 的
 * `resolve<Kind>Locator`。三类语法：
 *
 * - perp：HL coin（`BTC` / `kPEPE` / HIP-3 `xyz:XYZ100`），可带 `-USD` / `-USDC` 计价后缀；
 * - spot：Spot Market Locator（ADR-0167）——`@NNN` 或恰好两段的 `BASE/QUOTE`；
 * - outcome：OutcomeSlug（ADR-0162，官方逐字一致）或 raw outcome coin（`#` / `+` 前缀）。
 */
import { classifyMarket, type MarketKind } from "./classifyMarket";

/** 按 `kind` 判别的联合，`switch (target.kind)` 即收窄整个目标。 */
export type TradeLocator = {
  readonly [Kind in MarketKind]: {
    readonly kind: Kind;
    /** 去首尾空白后的定位串；交给 `kind` 对应 context 的 `resolve<Kind>Locator` 规范化。 */
    readonly locator: string;
  };
}[MarketKind];

// —— spot ——

export type SpotLocatorSyntax =
  | { readonly kind: "asset"; readonly wsCoin: string }
  | { readonly kind: "pair"; readonly pair: string };

const SPOT_ASSET_LOCATOR = /^@\d+$/;
/** pair 的一段：token 名 / 显示名字符集（`PUMP-26`、`2Z`、`kHYPE`）；挡 `..` 之类路径噪音。 */
const SPOT_PAIR_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** spot 定位串语法：`@NNN` → asset；恰好两段 token 名字符集的 `BASE/QUOTE` → pair；其余 `null`。 */
export function parseSpotLocator(raw: string): SpotLocatorSyntax | null {
  const value = raw.trim();
  if (SPOT_ASSET_LOCATOR.test(value)) return { kind: "asset", wsCoin: value };
  const parts = value.split("/");
  if (parts.length !== 2 || !parts.every((part) => SPOT_PAIR_SEGMENT.test(part))) return null;
  return { kind: "pair", pair: value };
}

// —— outcome ——

const OUTCOME_VENUE_SEPARATOR = ":";

/** 官方 `nO`：小写、删掉除空白和 `-` 外的全部标点、空白成 `-`、合并 `-`、去首尾 `-`。 */
export function normalizeOutcomeSlugSegment(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * 官方 `aO`：URL 输入 → OutcomeSlug 查表键。`:` 前后各归一一次，大小写 / 标点变体都落到规范 slug。
 */
export function canonicalizeOutcomeSlug(input: string): string {
  const separator = input.indexOf(OUTCOME_VENUE_SEPARATOR);
  return separator === -1
    ? normalizeOutcomeSlugSegment(input)
    : `${normalizeOutcomeSlugSegment(input.slice(0, separator))}${OUTCOME_VENUE_SEPARATOR}${normalizeOutcomeSlugSegment(input.slice(separator + 1))}`;
}

/**
 * OutcomeSlug 的 body 恒为 `<slug>-<side>`，归一后必含 `-`；perp（`BTC` / `kPEPE`）与 HIP-3
 *（`xyz:XYZ100`）的 coin 不含 `-`。spot 形与 raw outcome coin 由 {@link classifyTradeLocator} 先行分走。
 */
function isOutcomeSlugBody(locator: string): boolean {
  const canonical = canonicalizeOutcomeSlug(locator);
  return canonical.slice(canonical.indexOf(OUTCOME_VENUE_SEPARATOR) + 1).includes("-");
}

// —— perp ——

/**
 * perp coin 带计价后缀（`BTC-USD`、`eth-usdc`、`xyz:GOLD-USD`）：外部链接 / 旧 deeplink 的常见写法，
 * 归 perp，由 perps 规范化去后缀。代价：side 恰名 `usd` / `usdc` 的单段 OutcomeSlug 不可经 URL 直达
 *（官方 slug 无此形，ADR-0180 修订）。
 */
const PERP_QUOTE_SUFFIX = /-USDC?$/i;
const PERP_QUOTE_SUFFIXED = /^(?:[A-Za-z0-9]+:)?[A-Za-z0-9]+-USDC?$/i;

/** 去掉 perp 定位串末尾的 `-USD` / `-USDC` 计价后缀（大小写不敏感）；perps 规范化用。 */
export function stripPerpQuoteSuffix(locator: string): string {
  return locator.replace(PERP_QUOTE_SUFFIX, "");
}

/**
 * 定位串 → 市场类型。纯、同步、total（永不 throw），不查数据、从不产出默认市场。
 *
 * 判定顺序：raw outcome coin（`#` / `+`）→ outcome；spot 形（`@` / 含 `/`）且合 spot 定位串语法 → spot，
 * 不合（`ETH/foo/bar`、`@abc`）→ perp（交 perps reconciler 回落默认，不落到不相干的 spot 市场）；
 * 带计价后缀的 perp coin → perp；OutcomeSlug → outcome；其余 → perp。
 */
export function classifyTradeLocator(raw: string): TradeLocator {
  const locator = raw.trim();
  switch (classifyMarket(locator)) {
    case "outcome":
      return { kind: "outcome", locator };
    case "spot":
      return { kind: parseSpotLocator(locator) === null ? "perp" : "spot", locator };
    case "perp":
      return {
        kind: !PERP_QUOTE_SUFFIXED.test(locator) && isOutcomeSlugBody(locator) ? "outcome" : "perp",
        locator,
      };
  }
}

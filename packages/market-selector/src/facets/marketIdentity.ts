/**
 * Market Identity：当前 / 收藏市场的**展示标识**端口（ADR-0180 §5），与 Selector Entry 同构——端口在本包，
 * 各 context 实现（`<kind>MarketIdentity` 投影 + `useActive<Kind>MarketIdentity`）。
 *
 * 只含字符串标识：不带行情、不带 BigNumber、不引用 context 实体，所以不构成统一 `Market` 实体
 *（ADR-0025）。壳拿它渲染 trigger / 收藏项 / 列表行的名字与 logo，导航用 `kind` + `locator`。
 */
import type { SelectorMarketKind } from "./selectorFacets";

/** logo 标识：perp 按 coin、spot 按 base token（`tokenId` 查 branding，`symbol` 作字母头像兜底）。 */
export type MarketLogo =
  | { readonly kind: "perp"; readonly coin: string }
  | { readonly kind: "spot"; readonly symbol: string; readonly tokenId: string }
  | { readonly kind: "outcome" };

export interface MarketIdentity {
  readonly kind: SelectorMarketKind;
  /** 规范定位串（URL coin 段 / 导航入参）：perp coin、spot 定位串、OutcomeSlug。 */
  readonly locator: string;
  /** 展示名；`null` = 市场尚未在 universe 解析出来（壳自行兜底，如显示 `locator`）。 */
  readonly displayName: string | null;
  /** `null` = 市场未解析、无从取 logo。 */
  readonly logo: MarketLogo | null;
}

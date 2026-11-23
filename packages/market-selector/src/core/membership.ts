/**
 * tab 归属与子类派生（spec §1 / §7）。
 *
 * - 类别 tab（Crypto / TradFi / Spot / Outcome）互斥：一个市场只出现在其中一个。
 * - All / Favorites 是跨类别聚合；All 不含 Outcome，受 Strict 模式约束（ADR-0143）。
 * - 不上架的 spot（`isSelectorListed: false`）不进任何 tab 与搜索；All 另剔除 `isHiddenFromAllTab` 的 spot。
 * - 子类只渲染有市场的那些（不出禁用态），`all` 恒在首位。
 */
import {
  CRYPTO_SUB_CLASSES,
  TRADFI_SUB_CLASSES,
  type PerpSelectorFacets,
  type SelectorAssetClass,
  type SelectorFacets,
} from "../facets/selectorFacets";
import {
  ALL_SUB_TAB,
  MARKET_SELECTOR_SUB_TAB_GROUPS,
  type MarketSelectorMainTab,
  type MarketSelectorSubTabGroup,
} from "./views";

/** outcome 没有 `categoryKey` 时归入的子类。 */
export const OUTCOME_OTHER_CATEGORY = "other";

export interface MembershipOptions {
  /** 全局 Strict 模式（偏好 `strict`）。约束 All / Spot tab 与全局搜索（ADR-0143）。 */
  readonly strict: boolean;
}

/**
 * Strict 模式下是否可见：spot 须是 **Strict Market**（`isStrict`）；perp 须是 Strict 可见永续市场
 * （`isStrictVisible`）；outcome 恒可见。Strict 关时一律可见。
 */
export function passesStrict(facets: SelectorFacets, strict: boolean): boolean {
  if (!strict) return true;
  switch (facets.kind) {
    case "spot":
      return facets.isStrict;
    case "perp":
      return facets.isStrictVisible;
    case "outcome":
      return true;
  }
}

/** 是否在选择器上架：只有 spot 有不上架的情形（`isSelectorListed`）；perp / outcome 恒上架。tab 与搜索的共同前提。 */
export function isSelectorListed(facets: SelectorFacets): boolean {
  return facets.kind !== "spot" || facets.isSelectorListed;
}

function isInAllTab(facets: SelectorFacets, strict: boolean): boolean {
  if (facets.kind === "outcome") return false;
  if (facets.kind === "spot" && facets.isHiddenFromAllTab) return false;
  return passesStrict(facets, strict);
}

type CryptoTabPerp = PerpSelectorFacets & {
  readonly assetClass: Extract<SelectorAssetClass, { readonly assetClass: "crypto" }>;
};

/**
 * Crypto tab 成员（一级 tab 与子类计数同口径）：主 DEX 上资产类别为 crypto 的 perp。
 * HIP-3 的 crypto 类资产不进 Crypto，只留在 All 与搜索（与 HL 官方同口径，ADR-0143）。
 */
function isCryptoTabPerp(facets: SelectorFacets): facets is CryptoTabPerp {
  return facets.kind === "perp" && !facets.isHip3 && facets.assetClass?.assetClass === "crypto";
}

export function isInMainTab(
  facets: SelectorFacets,
  tab: MarketSelectorMainTab,
  options: MembershipOptions,
): boolean {
  if (!isSelectorListed(facets)) return false;
  switch (tab) {
    case "favorites":
      return facets.isFavorite;
    case "all":
      return isInAllTab(facets, options.strict);
    case "crypto":
      return isCryptoTabPerp(facets);
    case "tradfi":
      return facets.kind === "perp" && facets.assetClass?.assetClass === "tradfi";
    case "spot":
      return facets.kind === "spot" && passesStrict(facets, options.strict);
    case "outcome":
      return facets.kind === "outcome";
  }
}

/** 该记录在子类组里属于哪些子类（不含 `all`）。不属于该组的记录返回空数组。 */
function collectSubTabs(
  facets: SelectorFacets,
  group: MarketSelectorSubTabGroup,
): ReadonlyArray<string> {
  switch (group) {
    case "crypto":
      return isCryptoTabPerp(facets) ? facets.assetClass.subClasses : [];
    case "tradfi":
      return facets.kind === "perp" && facets.assetClass?.assetClass === "tradfi"
        ? [facets.assetClass.subClass]
        : [];
    case "spot":
      return facets.kind === "spot" ? [facets.quote] : [];
    case "outcome":
      return facets.kind === "outcome" ? [facets.outcomeCategory ?? OUTCOME_OTHER_CATEGORY] : [];
  }
}

export function isInSubTab(
  facets: SelectorFacets,
  group: MarketSelectorSubTabGroup,
  subTab: string,
): boolean {
  return subTab === ALL_SUB_TAB || collectSubTabs(facets, group).includes(subTab);
}

function orderedDataSubTabs(present: ReadonlySet<string>, last?: string): ReadonlyArray<string> {
  const sorted = [...present].filter((value) => value !== last).sort(compareCodeUnits);
  return last !== undefined && present.has(last) ? [...sorted, last] : sorted;
}

function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * 该组可见的子类（`all` 恒在首位，空子类隐藏）。`members` 应是该一级 tab 的成员。
 *
 * 顺序：Crypto / TradFi 按固定词表；Spot 计价币与 Outcome 分类从数据派生，按字母序
 * （与官方 outcome 子 tab 的顺序一致），`other` 恒在末尾。
 */
export function deriveSubTabs(
  members: ReadonlyArray<SelectorFacets>,
  group: MarketSelectorSubTabGroup,
): ReadonlyArray<string> {
  const present = new Set(members.flatMap((facets) => collectSubTabs(facets, group)));
  switch (group) {
    case "crypto":
      return [ALL_SUB_TAB, ...CRYPTO_SUB_CLASSES.filter((value) => present.has(value))];
    case "tradfi":
      return [ALL_SUB_TAB, ...TRADFI_SUB_CLASSES.filter((value) => present.has(value))];
    case "spot":
      return [ALL_SUB_TAB, ...orderedDataSubTabs(present)];
    case "outcome":
      return [ALL_SUB_TAB, ...orderedDataSubTabs(present, OUTCOME_OTHER_CATEGORY)];
  }
}

/**
 * 生效子类：偏好里的子类当轮派生不出来时回落 `all`（例如 annotation 还没到、换了网络）。
 * 不回写偏好——数据回来后自动恢复用户的选择。
 */
export function resolveSubTab(visible: ReadonlyArray<string>, preferred: string): string {
  return visible.includes(preferred) ? preferred : ALL_SUB_TAB;
}

const SUB_TAB_GROUPS: ReadonlySet<string> = new Set(MARKET_SELECTOR_SUB_TAB_GROUPS);

export function isSubTabGroup(tab: MarketSelectorMainTab): tab is MarketSelectorSubTabGroup {
  return SUB_TAB_GROUPS.has(tab);
}

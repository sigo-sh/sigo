import type { ReactNode } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import {
  MARKET_SELECTOR_MAIN_TABS,
  MARKET_SELECTOR_SUB_TAB_GROUPS,
  type MarketSelectorMainTab,
  type MarketSelectorSelection,
  type MarketSelectorSubTabGroup,
} from "@sigla/market-selector";
import { FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsTrigger } from "@sigla/uikit/ui/tabs";

import type { SelectorRow } from "./selectorRows";

interface MarketSelectorTabsProps {
  readonly selection: MarketSelectorSelection<SelectorRow>;
  /** Spot 计价币子类键（L1 名）→ chip 文案（显示名，mainnet `USDT0` → `USDT`）。 */
  readonly spotQuoteLabels: ReadonlyMap<string, string>;
  /** 偏好里的一级 tab；搜索态下不渲染 tab，清空关键词后回到它。 */
  readonly mainTab: MarketSelectorMainTab;
  readonly visibleTabs: ReadonlyArray<MarketSelectorMainTab>;
  readonly onMainTabChange: (tab: MarketSelectorMainTab) => void;
  readonly onSubTabChange: (group: MarketSelectorSubTabGroup, value: string) => void;
}

const MAIN_TAB_VALUES: ReadonlySet<string> = new Set(MARKET_SELECTOR_MAIN_TABS);
const SUB_TAB_GROUP_VALUES: ReadonlySet<string> = new Set(MARKET_SELECTOR_SUB_TAB_GROUPS);

function isMainTab(value: string): value is MarketSelectorMainTab {
  return MAIN_TAB_VALUES.has(value);
}

function isSubTabGroup(tab: MarketSelectorMainTab): tab is MarketSelectorSubTabGroup {
  return SUB_TAB_GROUP_VALUES.has(tab);
}

export function MarketSelectorTabs({
  selection,
  spotQuoteLabels,
  mainTab,
  visibleTabs,
  onMainTabChange,
  onSubTabChange,
}: MarketSelectorTabsProps) {
  const { t } = useLingui();

  // 全局搜索态：忽略当前 tab，tab 栏只报命中数（spec §4）。
  if (selection.view === "search") {
    const count = selection.rows.length;
    return (
      <div className="border-border/30 flex h-9 shrink-0 items-center border-b px-3">
        <span className="text-foreground text-label font-medium" data-testid="market-search-scope">
          <Trans>
            Search all · <Plural value={count} one="# result" other="# results" />
          </Trans>
        </span>
      </div>
    );
  }

  const favoritesCount = selection.favoritesCount;
  const mainLabels: Record<MarketSelectorMainTab, ReactNode> = {
    favorites: <Trans>★ Favorites ({favoritesCount})</Trans>,
    all: t`All`,
    crypto: t`Crypto`,
    tradfi: t`TradFi`,
    spot: t`Spot`,
    outcome: t({ message: "Outcome", context: "market-kind" }),
  };
  const subLabels: Record<string, string> = {
    all: t`All`,
    ai: t`AI`,
    defi: t`DeFi`,
    gaming: t`Gaming`,
    layer1: t`Layer 1`,
    layer2: t`Layer 2`,
    meme: t`Meme`,
    stocks: t`Stocks`,
    indices: t`Indices`,
    commodities: t`Commodities`,
    fx: t`FX`,
    preipo: t`Pre-IPO`,
    economics: t`Economics`,
    sports: t`Sports`,
    crypto: t`Crypto`,
    tradfi: t`TradFi`,
    other: t`Other`,
  };
  const subTabGroup = isSubTabGroup(mainTab) ? mainTab : null;

  return (
    <div className="flex shrink-0 flex-col">
      {/* px-3 落在 Tabs 外层（不在 TabsList 上）→ trade 变体的底边线左右各缩进 12px（jojo 稿） */}
      <Tabs
        value={mainTab}
        onValueChange={(value) => {
          if (isMainTab(value)) onMainTabChange(value);
        }}
        className="px-3"
      >
        <FlatTabsList variant="trade">
          {visibleTabs.map((tab) => (
            <TabsTrigger key={tab} value={tab} data-testid={`market-tab-${tab}`}>
              {mainLabels[tab]}
            </TabsTrigger>
          ))}
        </FlatTabsList>
      </Tabs>
      {subTabGroup !== null && selection.activeSubTab !== null ? (
        <Tabs
          value={selection.activeSubTab}
          onValueChange={(value) => onSubTabChange(subTabGroup, value)}
          className="border-border/30 border-b px-3 py-1.5"
        >
          <FlatTabsList variant="third" className="max-w-full overflow-x-auto">
            {selection.subTabs.map((tab) => (
              <TabsTrigger
                key={tab}
                value={tab}
                data-testid={`market-subtab-${subTabGroup}-${tab}`}
              >
                {/* Spot 计价币键是 L1 原值（USDC / USDT0 …），文案走显示名、不进 catalog（ADR-0167）。 */}
                {subLabels[tab] ??
                  (subTabGroup === "spot" ? spotQuoteLabels.get(tab) : undefined) ??
                  tab}
              </TabsTrigger>
            ))}
          </FlatTabsList>
        </Tabs>
      ) : null}
    </div>
  );
}

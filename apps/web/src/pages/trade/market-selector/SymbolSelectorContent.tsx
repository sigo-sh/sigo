/** MarketSelector 主体：搜索、主/子 tab、统一市场表与快捷键。 */
import { Trans } from "@lingui/react/macro";

import { useToggleOutcomeFavorite } from "@sigla/outcome";
import { useToggleCoinFavorite } from "@sigla/perps";
import { useToggleSpotFavorite } from "@sigla/spot";

import { MarketSelectorTabs } from "./MarketSelectorTabs";
import type { SelectorRow, SelectorTarget } from "./selectorRows";
import { SymbolFilterBar } from "./SymbolFilterBar";
import { SymbolShortcutsFooter } from "./SymbolShortcutsFooter";
import { SymbolTable } from "./SymbolTable";
import { useSymbolKeyboardNav } from "./useSymbolKeyboardNav";
import { useSymbolSelector } from "./useSymbolSelector";

interface SymbolSelectorContentProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly currentCoin: string | null;
  readonly onSelectTarget: (target: SelectorTarget) => void;
  readonly outcomeEnabled?: boolean;
}

/** Pre-IPO 说明的出处：部署方 trade[XYZ] 的 Pre-IPO Perpetuals 文档（spec §1.2）。 */
const PRE_IPO_DOC_URL = "https://docs.trade.xyz/perpetuals/markets/pre-ipo-perpetuals";

export function SymbolSelectorContent({
  open,
  onClose,
  currentCoin,
  onSelectTarget,
  outcomeEnabled = true,
}: SymbolSelectorContentProps) {
  const togglePerpFavorite = useToggleCoinFavorite();
  const toggleSpotFavorite = useToggleSpotFavorite();
  const toggleOutcomeFavorite = useToggleOutcomeFavorite();

  const {
    selection,
    spotQuoteLabels,
    mainTab,
    visibleTabs,
    setMainTab,
    setSubTab,
    strict,
    setStrict,
    setSortPreset,
    keyword,
    setKeyword,
  } = useSymbolSelector({ outcomeAllowed: outcomeEnabled, isOpen: open });
  const { rows } = selection;
  const searching = selection.view === "search";

  const handleSelect = (target: SelectorTarget) => {
    onClose();
    onSelectTarget(target);
  };

  const toggleFavorite = (row: SelectorRow) => {
    const { favorite } = row.display;
    if (favorite.kind === "perp") togglePerpFavorite(favorite.key);
    else if (favorite.kind === "spot") toggleSpotFavorite(favorite.key);
    else toggleOutcomeFavorite(favorite.key);
  };

  const moveMainTab = (offset: -1 | 1) => {
    const currentIndex = visibleTabs.indexOf(mainTab);
    const nextIndex = (currentIndex + offset + visibleTabs.length) % visibleTabs.length;
    const nextTab = visibleTabs[nextIndex];
    if (nextTab) setMainTab(nextTab);
  };

  const { activeIndex, setActiveIndex } = useSymbolKeyboardNav({
    open,
    rowCount: rows.length,
    onMoveTab: searching ? null : moveMainTab,
    onSelectIndex: (index) => {
      const row = rows[index];
      if (row) handleSelect(row.display.target);
    },
    onToggleFavoriteIndex: (index) => {
      const row = rows[index];
      if (row) toggleFavorite(row);
    },
    onClose,
  });
  const tableScrollResetKey = [
    selection.view,
    selection.activeSubTab,
    strict,
    selection.sortPreset,
    keyword,
  ].join(":");
  const showsPreIpoNote = selection.view === "tradfi" && selection.activeSubTab === "preipo";

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <SymbolFilterBar
        keyword={keyword}
        setKeyword={setKeyword}
        isStrict={strict}
        setIsStrict={setStrict}
        showStrict={selection.showsStrictToggle}
      />
      <MarketSelectorTabs
        selection={selection}
        spotQuoteLabels={spotQuoteLabels}
        mainTab={mainTab}
        visibleTabs={visibleTabs}
        onMainTabChange={(tab) => {
          setMainTab(tab);
          setActiveIndex(0);
        }}
        onSubTabChange={setSubTab}
      />
      {showsPreIpoNote ? (
        <p
          className="text-muted-foreground border-border/30 text-label shrink-0 border-b px-3 py-2 leading-relaxed"
          data-testid="market-preipo-note"
        >
          <Trans>
            Pre-IPO perps track a private company&apos;s anticipated public listing. They are not
            shares or IPO allocations; until listing, prices come from the deployer&apos;s internal
            oracle, and the contract converts to a standard equity perp after the stock starts
            trading.
          </Trans>{" "}
          <a href={PRE_IPO_DOC_URL} target="_blank" rel="noreferrer" className="underline">
            <Trans>Read the trade[XYZ] Pre-IPO docs</Trans>
          </a>
        </p>
      ) : null}
      <SymbolTable
        selection={selection}
        scrollResetKey={tableScrollResetKey}
        onSortPresetChange={setSortPreset}
        currentCoin={currentCoin}
        activeIndex={activeIndex}
        onSelect={handleSelect}
        onToggleFavorite={toggleFavorite}
        onHoverRow={setActiveIndex}
        emptyState={
          selection.view === "favorites" ? (
            <span data-testid="market-favorites-empty">
              <Trans>No favorites yet. Tap ☆ next to a market to add it here.</Trans>
            </span>
          ) : (
            <Trans>No markets match your filter.</Trans>
          )
        }
      />
      <SymbolShortcutsFooter />
    </div>
  );
}

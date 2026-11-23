// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MarketSelectorSelection } from "@sigla/market-selector";
import { outcomeFavoritesStore } from "@sigla/outcome/testing";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { outcomeRow, perpRow, selectionOf } from "./selectorRow.fixture";
import type { SelectorRow } from "./selectorRows";
import { SymbolSelectorContent } from "./SymbolSelectorContent";

const { setStrict, selectorState } = vi.hoisted(() => ({
  setStrict: vi.fn(),
  selectorState: { selection: null as unknown, filterBarProps: null as unknown },
}));

vi.mock("./useSymbolSelector", () => ({
  useSymbolSelector: () => ({
    selection: selectorState.selection,
    mainTab: (selectorState.selection as MarketSelectorSelection<SelectorRow>).view,
    visibleTabs: ["favorites", "all", "crypto", "tradfi", "spot", "outcome"],
    setMainTab: vi.fn(),
    setSubTab: vi.fn(),
    strict: true,
    setStrict,
    setSortPreset: vi.fn(),
    keyword: "",
    setKeyword: vi.fn(),
  }),
}));
vi.mock("./MarketSelectorTabs", () => ({ MarketSelectorTabs: () => null }));
vi.mock("./SymbolFilterBar", () => ({
  SymbolFilterBar: (props: unknown) => {
    selectorState.filterBarProps = props;
    return null;
  },
}));
vi.mock("./SymbolShortcutsFooter", () => ({ SymbolShortcutsFooter: () => null }));
vi.mock("./SymbolTable", () => ({
  SymbolTable: ({
    selection,
    onToggleFavorite,
    emptyState,
  }: {
    readonly selection: MarketSelectorSelection<SelectorRow>;
    readonly onToggleFavorite: (row: SelectorRow) => void;
    readonly emptyState: React.ReactNode;
  }) =>
    selection.rows[0] ? (
      <button type="button" onClick={() => onToggleFavorite(selection.rows[0]!)}>
        Toggle row favorite
      </button>
    ) : (
      <div>{emptyState}</div>
    ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderContent() {
  render(
    <SymbolSelectorContent open currentCoin={null} onClose={vi.fn()} onSelectTarget={vi.fn()} />,
  );
}

describe("SymbolSelectorContent", () => {
  it("鼠标星标与选中行 Cmd+S dispatch 同一个稳定 identity，重复调用即取消路径", () => {
    selectorState.selection = selectionOf([outcomeRow("Q")], { mainTab: "outcome" });
    // outcome 收藏走真 store：记录每次 toggle 后的集合。
    outcomeFavoritesStore.setState({ keys: [] });
    const snapshots: Array<readonly string[]> = [];
    const unsubscribe = outcomeFavoritesStore.subscribe((state) => snapshots.push(state.keys));
    renderContent();

    fireEvent.click(screen.getByRole("button", { name: "Toggle row favorite" }));
    fireEvent.keyDown(document, { key: "s", metaKey: true });
    unsubscribe();

    expect(snapshots).toEqual([["question:42"], []]);
  });

  it("Strict 开关在 All / Spot 露出、读写同一个全局值；其余 tab 不露出", () => {
    for (const mainTab of ["all", "spot"] as const) {
      selectorState.selection = selectionOf([perpRow("BTC")], { mainTab });
      renderContent();
      expect(selectorState.filterBarProps).toMatchObject({
        isStrict: true,
        setIsStrict: setStrict,
        showStrict: true,
      });
      cleanup();
    }
    for (const mainTab of ["crypto", "tradfi", "outcome", "favorites"] as const) {
      selectorState.selection = selectionOf([perpRow("BTC")], { mainTab });
      renderContent();
      expect(selectorState.filterBarProps).toMatchObject({ showStrict: false });
      cleanup();
    }
  });

  it("Favorites 空态明确说还没有收藏并指引点 ☆", () => {
    selectorState.selection = selectionOf([perpRow("BTC")], { mainTab: "favorites" });
    renderContent();

    expect(screen.getByTestId("market-favorites-empty").textContent).toContain("No favorites yet");
  });

  it("TradFi · Pre-IPO 子类顶部有说明条并附部署方文档链接；其他子类没有", () => {
    selectorState.selection = selectionOf([perpRow("xyz:OURA", { dex: "xyz" })], {
      mainTab: "tradfi",
      subTabs: { crypto: "all", tradfi: "preipo", spot: "all", outcome: "all" },
    });
    renderContent();

    const note = screen.getByTestId("market-preipo-note");
    expect(note.querySelector("a")?.getAttribute("href")).toBe(
      "https://docs.trade.xyz/perpetuals/markets/pre-ipo-perpetuals",
    );

    cleanup();
    selectorState.selection = selectionOf([perpRow("xyz:OURA", { dex: "xyz" })], {
      mainTab: "tradfi",
    });
    renderContent();
    expect(screen.queryByTestId("market-preipo-note")).toBeNull();
  });
});

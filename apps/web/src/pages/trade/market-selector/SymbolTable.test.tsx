// @vitest-environment jsdom
// 行渲染边界（ADR-0151 决策 1，SIGLA-899）：`SymbolTable` 因 TanStack Virtual 不被 React Compiler 编译，
// 行抽成 `SymbolTableRow` 由编译器缓存——行对象不变的行，单元格子树不重渲；只有变了的那行重渲。
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render } from "@/platform/i18n/renderWithI18n.fixture";

import { perpRow, selectionOf } from "./selectorRow.fixture";
import type { SelectorRow } from "./selectorRows";
import { SymbolTable } from "./SymbolTable";

const mocks = vi.hoisted(() => ({
  infoRenders: [] as string[],
  selection: null as unknown,
}));

// jsdom 没有布局，真 virtualizer 一行都不出；替成「全部行都在视口」。
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, start: index * 40, size: 40 })),
    getTotalSize: () => count * 40,
    scrollToOffset: () => undefined,
    scrollToIndex: () => undefined,
  }),
}));
// 名称格换成渲染计数器：本文件钉的是「哪几行重渲」，格内版式有 cells.test 管。
vi.mock("./cells", () => ({
  SymbolInfoCell: ({ row }: { readonly row: SelectorRow }) => {
    mocks.infoRenders.push(row.key);
    return null;
  },
  MarketMetricCell: () => null,
}));

// 集成用例：真 `SymbolSelectorContent` 装配真 `SymbolTable`，数据 hook 换成可控 selection；
// 这里钉的是 `handleSelect` / `toggleFavorite` / `setActiveIndex` 这几个真 handler 跨轮稳定。
// perp 收藏走真 `useToggleCoinFavorite`：store action 是稳定引用（zustand selector 取的同一个函数）。
vi.mock("./useSymbolSelector", () => {
  const noop = () => undefined;
  const visibleTabs = ["favorites", "all", "crypto", "tradfi", "spot", "outcome"];
  return {
    useSymbolSelector: () => ({
      selection: mocks.selection,
      mainTab: "all",
      visibleTabs,
      setMainTab: noop,
      setSubTab: noop,
      strict: true,
      setStrict: noop,
      setSortPreset: noop,
      keyword: "",
      setKeyword: noop,
    }),
  };
});
vi.mock("./MarketSelectorTabs", () => ({ MarketSelectorTabs: () => null }));
vi.mock("./SymbolFilterBar", () => ({ SymbolFilterBar: () => null }));
vi.mock("./SymbolShortcutsFooter", () => ({ SymbolShortcutsFooter: () => null }));

const { SymbolSelectorContent } = await import("./SymbolSelectorContent");

/** 模块级常量：真屏的 handler 由 React Compiler 按成员缓存，跨轮同一引用。 */
const HANDLERS = {
  onSortPresetChange: () => undefined,
  onSelect: () => undefined,
  onToggleFavorite: () => undefined,
  onHoverRow: () => undefined,
};

function table(rows: ReadonlyArray<SelectorRow>) {
  return (
    <SymbolTable
      {...HANDLERS}
      selection={selectionOf(rows)}
      scrollResetKey="all"
      currentCoin={null}
      activeIndex={-1}
      emptyState={null}
    />
  );
}

afterEach(() => {
  cleanup();
  mocks.infoRenders = [];
});

describe("SymbolTable 行渲染", () => {
  it("只换一个行对象（顺序不变）：只有该行重渲", () => {
    const btc = perpRow("BTC", { volume: "900" });
    const eth = perpRow("ETH", { volume: "800" });
    const sol = perpRow("SOL", { volume: "700" });
    const view = render(table([btc, eth, sol]));
    expect(mocks.infoRenders).toEqual(["perp:BTC", "perp:ETH", "perp:SOL"]);
    mocks.infoRenders = [];

    view.rerender(table([btc, perpRow("ETH", { volume: "800" }), sol]));

    expect(mocks.infoRenders).toEqual(["perp:ETH"]);
  });

  it("行对象全不变、只换整表数组：零重渲", () => {
    const rows = [perpRow("BTC", { volume: "900" }), perpRow("ETH", { volume: "800" })];
    const view = render(table(rows));
    mocks.infoRenders = [];

    view.rerender(table([...rows]));

    expect(mocks.infoRenders).toEqual([]);
  });
});

describe("SymbolSelectorContent 装配下的行渲染", () => {
  const onClose = () => undefined;
  const onSelectTarget = () => undefined;
  const content = () => (
    <SymbolSelectorContent
      open
      onClose={onClose}
      currentCoin={null}
      onSelectTarget={onSelectTarget}
    />
  );

  it("只换一个行对象：真 handler 跨轮稳定，只有该行重渲", () => {
    const btc = perpRow("BTC", { volume: "900" });
    const eth = perpRow("ETH", { volume: "800" });
    const sol = perpRow("SOL", { volume: "700" });
    mocks.selection = selectionOf([btc, eth, sol]);
    const view = render(content());
    expect(mocks.infoRenders).toEqual(["perp:BTC", "perp:ETH", "perp:SOL"]);
    mocks.infoRenders = [];

    mocks.selection = selectionOf([btc, perpRow("ETH", { volume: "800" }), sol]);
    view.rerender(content());

    expect(mocks.infoRenders).toEqual(["perp:ETH"]);
  });
});

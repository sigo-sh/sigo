import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { LeaderboardOrdering, WindowedLeaderboardRow } from "@sigla/leaderboard";
import {
  DEFAULT_LEADERBOARD_ORDERING,
  LeaderboardRow,
  projectLeaderboardWindow,
} from "@sigla/leaderboard/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { LeaderboardTable } from "./LeaderboardTable";

const ADDRESS = "0x499300000000000000000000000000000000f291";
let viewportWidth = 1200;
const viewportListeners = new Set<() => void>();
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: query === "(max-width: 1000px)" && viewportWidth <= 1000,
  media: query,
  addEventListener: (_: string, listener: () => void) => viewportListeners.add(listener),
  removeEventListener: (_: string, listener: () => void) => viewportListeners.delete(listener),
}));
beforeEach(() => {
  vi.restoreAllMocks();
  viewportWidth = 1200;
  viewportListeners.clear();
});
function resizeViewport(width: number) {
  act(() => {
    viewportWidth = width;
    viewportListeners.forEach((listener) => listener());
  });
}
const SORT_HEADERS = [
  ["Account Value", "accountValue"],
  ["PNL (All-time)", "pnl"],
  ["ROI (All-time)", "roi"],
  ["Volume (All-time)", "volume"],
] as const;

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function renderTable(node: ReactNode) {
  return render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>{node}</TooltipProvider>
    </I18nProvider>,
  );
}

function windowedRow(): WindowedLeaderboardRow {
  const performance = {
    pnl: new BigNumber("1"),
    roi: new BigNumber("0.1"),
    volume: new BigNumber("10"),
  };
  const rankedRow = {
    rank: 1,
    row: new LeaderboardRow({
      sourceIndex: 0,
      address: ADDRESS,
      displayName: "Lao Gan Ma",
      accountValue: new BigNumber("100"),
      performances: {
        day: performance,
        week: performance,
        month: performance,
        allTime: performance,
      },
    }),
  };
  const [result] = projectLeaderboardWindow([rankedRow], "allTime");
  if (result === undefined) throw new Error("Expected a windowed leaderboard row");
  return result;
}

function table(
  ordering: LeaderboardOrdering = DEFAULT_LEADERBOARD_ORDERING,
  onSort = vi.fn(),
  windowLabel = "All-time",
) {
  return (
    <LeaderboardTable
      rows={[windowedRow()]}
      ordering={ordering}
      onSort={onSort}
      windowLabel={windowLabel}
      traderHref={(address) => `/en-US/traders/${address}`}
      onOpenTrader={vi.fn()}
    />
  );
}

describe("LeaderboardTable sorting headers", () => {
  it("仅四个金融表头是键盘可达控件，并同步暴露 aria-sort 与图标状态", () => {
    renderTable(table());

    expect(screen.getAllByRole("button")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Account Value" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "PNL (All-time)" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "ROI (All-time)" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Volume (All-time)" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Rank" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Trader" })).toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "PNL (All-time)" }).getAttribute("aria-sort"),
    ).toBe("descending");
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("none");
    expect(
      screen
        .getByRole("button", { name: "PNL (All-time)" })
        .querySelector("svg")
        ?.getAttribute("data-sort-direction"),
    ).toBe("desc");
  });

  it.each(SORT_HEADERS)("%s 用键盘激活时把 %s 交给单一 owner", async (label, key) => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    renderTable(table(DEFAULT_LEADERBOARD_ORDERING, onSort));

    screen.getByRole("button", { name: label }).focus();
    await user.keyboard("{Enter}");

    expect(onSort).toHaveBeenCalledWith(key);
  });

  it("Rank/Trader 保持非控件语义", () => {
    renderTable(table());

    expect(screen.getByRole("columnheader", { name: "Rank" }).getAttribute("aria-sort")).toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Trader" }).getAttribute("aria-sort"),
    ).toBeNull();
  });
});

describe("LeaderboardTable Trader row", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("pointer 激活整行时用完整地址打开交易员页", async () => {
    const user = userEvent.setup();
    const onOpenTrader = vi.fn();
    renderTable(
      <LeaderboardTable
        rows={[windowedRow()]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="All-time"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={onOpenTrader}
      />,
    );

    await user.click(screen.getByRole("row", { name: "Open trader Lao Gan Ma" }));

    expect(onOpenTrader).toHaveBeenCalledWith(ADDRESS);
  });

  it("整行可聚焦并用 Enter 打开交易员页", () => {
    const onOpenTrader = vi.fn();
    renderTable(
      <LeaderboardTable
        rows={[windowedRow()]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="All-time"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={onOpenTrader}
      />,
    );
    const traderRow = screen.getByRole("row", {
      name: "Open trader Lao Gan Ma",
    });

    traderRow.focus();
    fireEvent.keyDown(traderRow, { key: "Enter" });

    expect(document.activeElement).toBe(traderRow);
    expect(onOpenTrader).toHaveBeenCalledWith(ADDRESS);
  });

  it("嵌套 interactive 控件的 pointer 与 Enter 不触发行导航", async () => {
    const user = userEvent.setup();
    const onOpenTrader = vi.fn();
    renderTable(
      <LeaderboardTable
        rows={[windowedRow()]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="All-time"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={onOpenTrader}
      />,
    );
    const traderRow = screen.getByRole("row", {
      name: "Open trader Lao Gan Ma",
    });
    const nestedButton = document.createElement("button");
    nestedButton.textContent = "Future action";
    traderRow.querySelector("td")?.append(nestedButton);

    await user.click(nestedButton);
    fireEvent.keyDown(nestedButton, { key: "Enter", bubbles: true });

    expect(onOpenTrader).not.toHaveBeenCalled();
  });

  it("可排序列头后缀与传入的窗口投影一致", () => {
    const source = windowedRow();
    const dayPerformance = {
      pnl: new BigNumber("24"),
      roi: new BigNumber("0.24"),
      volume: new BigNumber("240"),
    };
    renderTable(
      <LeaderboardTable
        rows={[{ ...source, performance: dayPerformance }]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="24h"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "PNL (24h)" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "ROI (24h)" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Volume (24h)" })).not.toBeNull();
    expect(screen.getByRole("cell", { name: "$24.00" })).not.toBeNull();
    expect(screen.getByRole("cell", { name: "24.00%" })).not.toBeNull();
    expect(screen.getByRole("cell", { name: "$240.00" })).not.toBeNull();
  });
});

describe("Leaderboard responsive cards", () => {
  it("1001 保留六列，1000/390 切为 Trader 标题与按顺序的五组 label:value", () => {
    viewportWidth = 1001;
    renderTable(table(DEFAULT_LEADERBOARD_ORDERING, vi.fn(), "7D"));
    expect(screen.getAllByRole("columnheader")).toHaveLength(6);
    for (const width of [1000, 390]) {
      resizeViewport(width);
      expect(screen.queryByRole("table")).toBeNull();
      const card = screen.getByRole("link", { name: "Open trader Lao Gan Ma" });
      expect(within(card).getByText("Lao Gan Ma")).not.toBeNull();
      expect([...card.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
        "Rank",
        "Account Value",
        "PNL (7D)",
        "ROI (7D)",
        "Volume (7D)",
      ]);
      expect([...card.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
        "Lao Gan Ma",
        "1",
        "$100.00",
        "$1.00",
        "10.00%",
        "$10.00",
      ]);
    }
  });

  it("整卡 pointer/Enter 打开同一交易员页，嵌套控件不导航", async () => {
    viewportWidth = 1000;
    const user = userEvent.setup();
    const onOpenTrader = vi.fn();
    renderTable(
      <LeaderboardTable
        rows={[windowedRow()]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="All-time"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={onOpenTrader}
      />,
    );
    const card = screen.getByRole("link", { name: "Open trader Lao Gan Ma" });
    await user.click(card);
    card.focus();
    await user.keyboard("{Enter}");
    expect(onOpenTrader).toHaveBeenCalledTimes(2);
    expect(onOpenTrader).toHaveBeenLastCalledWith(ADDRESS);
    const nestedButton = document.createElement("button");
    card.append(nestedButton);
    await user.click(nestedButton);
    fireEvent.keyDown(nestedButton, { key: "Enter", bubbles: true });
    expect(onOpenTrader).toHaveBeenCalledTimes(2);
  });
});

describe("Leaderboard value tone and Trader identity", () => {
  it.each([1200, 1000])("%ipx 的 PNL/ROI 正负零有语义色，账户价值/成交量保持中性", (width) => {
    viewportWidth = width;
    const source = windowedRow();
    const rows = ["2", "-2", "0"].map((value, index) => ({
      ...source,
      rank: index + 1,
      row: new LeaderboardRow({
        ...source.row,
        address: `0x${String(index + 1).padStart(40, "0")}`,
        displayName: `Trader ${index}`,
      }),
      performance: {
        pnl: new BigNumber(value),
        roi: new BigNumber(value).dividedBy(100),
        volume: new BigNumber("10"),
      },
    }));
    renderTable(
      <LeaderboardTable
        rows={rows}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="7D"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={vi.fn()}
      />,
    );
    for (const [index, tone] of [
      [0, "text-long"],
      [1, "text-short"],
      [2, "text-foreground"],
    ] as const) {
      const item = screen.getByRole(width > 1000 ? "row" : "link", {
        name: `Open trader Trader ${index}`,
      });
      const values =
        width > 1000
          ? [...item.querySelectorAll("td")].slice(2)
          : [...item.querySelectorAll("dd")].slice(2);
      expect(values[1]?.classList.contains(tone)).toBe(true);
      expect(values[2]?.classList.contains(tone)).toBe(true);
      for (const value of [values[0], values[3]]) {
        expect(value?.classList.contains("text-long")).toBe(false);
        expect(value?.classList.contains("text-short")).toBe(false);
      }
    }
  });

  it.each([1200, 1000])(
    "%ipx 昵称有隐藏图标、hover/focus地址浮层，昵称click/Enter仍开交易员页",
    async (width) => {
      viewportWidth = width;
      const user = userEvent.setup();
      const onOpenTrader = vi.fn();
      renderTable(
        <LeaderboardTable
          rows={[windowedRow()]}
          ordering={DEFAULT_LEADERBOARD_ORDERING}
          onSort={vi.fn()}
          windowLabel="7D"
          traderHref={(address) => `/en-US/traders/${address}`}
          onOpenTrader={onOpenTrader}
        />,
      );
      const trigger = screen.getByRole("link", { name: "Lao Gan Ma" });
      expect(trigger.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      await user.hover(trigger);
      expect((await screen.findByRole("tooltip")).textContent).toBe(ADDRESS);
      await user.unhover(trigger);
      trigger.focus();
      expect((await screen.findByRole("tooltip")).textContent).toBe(ADDRESS);
      await user.click(trigger);
      fireEvent.keyDown(trigger, { key: "Enter" });
      expect(onOpenTrader).toHaveBeenCalledTimes(2);
      expect(onOpenTrader).toHaveBeenLastCalledWith(ADDRESS);
    },
  );

  it("无名行只有截断地址，不增加图标或浮层触发区", () => {
    const source = windowedRow();
    renderTable(
      <LeaderboardTable
        rows={[{ ...source, row: new LeaderboardRow({ ...source.row, displayName: null }) }]}
        ordering={DEFAULT_LEADERBOARD_ORDERING}
        onSort={vi.fn()}
        windowLabel="7D"
        traderHref={(address) => `/en-US/traders/${address}`}
        onOpenTrader={vi.fn()}
      />,
    );
    const trader = screen.getByRole("cell", { name: "0x4993...f291" });
    expect(trader.querySelector("svg")).toBeNull();
    expect(trader.querySelector('[data-slot="tooltip-trigger"]')).toBeNull();
  });
});

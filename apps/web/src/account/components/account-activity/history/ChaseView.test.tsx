// @vitest-environment jsdom
import { useState, type ComponentProps, type ReactElement } from "react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket, PerpsChaseRunnerContext } from "@sigla/perps/testing";
import type { AccountActivityOrdering } from "@sigla/portfolio";
import { SpotChaseRunnerContext, SpotMarket } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { accountActivityTableSorting } from "../accountActivitySorting";
import { ChaseView } from "./ChaseView";

const { submitToastMock } = vi.hoisted(() => ({
  submitToastMock: vi.fn(
    ({ run }: { run: () => Promise<unknown>; loading: string; resolve: () => unknown }) =>
      Promise.resolve(run()),
  ),
}));
const terminate = vi.fn().mockResolvedValue(undefined);
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const ACTIVE_COLUMN_HEADERS = [
  "Market",
  "Size",
  "Executed Size",
  "Average Price",
  "Max Distance",
  "% Completed",
  "Reduce Only",
  "Creation Time",
  "Terminate",
];
let sessions: unknown[] = [];
let spotSessions: unknown[] = [];
/** spot chase runner 替身：经 `/testing` 门的 runner context 注入，真 `useSpotChaseSessions` 读它的快照。 */
const spotRunner = {
  subscribe: () => () => undefined,
  sessionsSnapshot: () => spotSessions,
  terminate: () => Promise.resolve(),
} as unknown as ComponentProps<typeof SpotChaseRunnerContext.Provider>["value"];

/** perps chase runner 替身：同样经 `/testing` 门的 runner context 注入，真 `useChaseRunner` / `useChaseSessions` 读它。 */
const perpRunner = {
  subscribe: () => () => undefined,
  sessionsSnapshot: () => sessions,
  terminate,
} as unknown as ComponentProps<typeof PerpsChaseRunnerContext.Provider>["value"];
vi.mock("@sigla/uikit/ui/submit-toast", () => ({ submitToast: submitToastMock }));

/** 与 AccountActivityView 同一条接线：会话内排序状态 → 有效排序 + 两态切换。 */
function ChaseHarness(): ReactElement {
  const [active, setActive] = useState<AccountActivityOrdering | null>(null);
  const [history, setHistory] = useState<AccountActivityOrdering | null>(null);
  return (
    <PerpsChaseRunnerContext.Provider value={perpRunner}>
      <SpotChaseRunnerContext.Provider value={spotRunner}>
        <ChaseView
          sorting={{
            active: accountActivityTableSorting("chaseActive", active, setActive),
            history: accountActivityTableSorting("chaseHistory", history, setHistory),
          }}
        />
      </SpotChaseRunnerContext.Provider>
    </PerpsChaseRunnerContext.Provider>
  );
}

function chaseSession(chaseId: string, fields: { createdAt: number; totalSize: string }) {
  return {
    chaseId,
    market,
    side: "buy",
    totalSize: fields.totalSize,
    remainingSize: fields.totalSize,
    filledNotional: "0",
    reduceOnly: false,
    boundaryPrice: null,
    currentLeg: null,
    createdAt: fields.createdAt,
    status: "active",
  };
}

afterEach(() => {
  cleanup();
  sessions = [];
  spotSessions = [];
  terminate.mockClear();
  submitToastMock.mockClear();
});

describe("ChaseView", () => {
  it("Active / History 空态都保留表头（官方），空态横跨全列", () => {
    render(<ChaseHarness />);

    const activePanel = within(screen.getByTestId("chase-active-panel"));
    expect(activePanel.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(
      ACTIVE_COLUMN_HEADERS,
    );
    const empty = activePanel.getByTestId("chase-active-empty");
    expect(empty.textContent).toBe("No chases yet");
    expect(empty.closest("td")?.colSpan).toBe(9);
    expect(activePanel.getAllByRole("row")).toHaveLength(2);
    expect(screen.queryByTestId("chase-lifecycle-alert")).toBeNull();

    fireEvent.mouseDown(screen.getByTestId("chase-history-tab"));
    const historyPanel = within(screen.getByTestId("chase-history-panel"));
    expect(historyPanel.getAllByRole("columnheader")).toHaveLength(8);
    expect(historyPanel.getByTestId("chase-history-empty").closest("td")?.colSpan).toBe(8);
  });

  it("Active 使用官方列展示运行中会话并可终止", async () => {
    sessions = [
      {
        chaseId: "chase-1",
        market,
        side: "buy",
        totalSize: "0.25",
        remainingSize: "0.15",
        filledNotional: "200",
        reduceOnly: false,
        boundaryPrice: new BigNumber("1916.7"),
        currentLeg: {
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
          price: "2000",
          size: "0.15",
        },
        createdAt: 1_000,
        status: "active",
      },
    ];
    render(<ChaseHarness />);

    const activePanel = within(screen.getByTestId("chase-active-panel"));
    expect(activePanel.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(
      ACTIVE_COLUMN_HEADERS,
    );
    expect(activePanel.getByText("ETH")).toBeTruthy();
    expect(activePanel.getByText("0.2500 ETH")).toBeTruthy();
    expect(activePanel.getByText("0.1000 ETH")).toBeTruthy();
    expect(activePanel.getByText("40.00%")).toBeTruthy();
    expect(activePanel.getByText("1,916.7")).toBeTruthy();
    // 均价 200 / 0.1 = 2,000：保留官方尾零
    expect(activePanel.getByText("2,000.0")).toBeTruthy();
    expect(activePanel.queryByText("Remaining Size")).toBeNull();
    expect(activePanel.queryByText("Current Price")).toBeNull();
    fireEvent.click(screen.getByTestId("chase-terminate-btn"));
    await waitFor(() => expect(terminate).toHaveBeenCalledWith("chase-1"));
    const toastOptions = submitToastMock.mock.calls[0]?.[0];
    if (toastOptions === undefined) throw new Error("测试夹具未捕获 submitToast 调用");
    expect(toastOptions.loading).toBe("Terminating chase order.");
    expect(toastOptions.resolve()).toEqual({
      tone: "success",
      message: "Chase order terminated.",
    });
  });

  it("Active 默认按 Creation Time 降序并高亮该列；点 Size 从升序起、再点翻成降序；Terminate 不可排", () => {
    sessions = [
      chaseSession("chase-old-big", { createdAt: 1_000, totalSize: "3" }),
      chaseSession("chase-new-mid", { createdAt: 2_000, totalSize: "2" }),
      chaseSession("chase-mid-small", { createdAt: 1_500, totalSize: "1" }),
    ];
    render(<ChaseHarness />);

    const activePanel = within(screen.getByTestId("chase-active-panel"));
    const sizes = () =>
      activePanel
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[1]?.textContent);
    expect(sizes()).toEqual(["2.0000 ETH", "1.0000 ETH", "3.0000 ETH"]);
    expect(
      activePanel.getByRole("columnheader", { name: "Creation Time" }).getAttribute("aria-sort"),
    ).toBe("descending");

    fireEvent.click(activePanel.getByTestId("sort-size"));
    expect(sizes()).toEqual(["1.0000 ETH", "2.0000 ETH", "3.0000 ETH"]);
    expect(activePanel.getByRole("columnheader", { name: "Size" }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    fireEvent.click(activePanel.getByTestId("sort-size"));
    expect(sizes()).toEqual(["3.0000 ETH", "2.0000 ETH", "1.0000 ETH"]);
    expect(
      activePanel.getByRole("columnheader", { name: "Creation Time" }).getAttribute("aria-sort"),
    ).toBe("none");
    expect(
      within(activePanel.getByRole("columnheader", { name: "Terminate" })).queryByRole("button"),
    ).toBeNull();
  });

  it("History 默认按 Time 降序并高亮该列", () => {
    sessions = [
      { ...chaseSession("chase-early", { createdAt: 1_000, totalSize: "1" }), status: "stopped" },
      { ...chaseSession("chase-late", { createdAt: 2_000, totalSize: "2" }), status: "stopped" },
    ];
    render(<ChaseHarness />);

    fireEvent.mouseDown(screen.getByTestId("chase-history-tab"));
    const historyPanel = within(screen.getByTestId("chase-history-panel"));
    expect(
      historyPanel
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[2]?.textContent),
    ).toEqual(["2.0000 ETH", "1.0000 ETH"]);
    expect(historyPanel.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("spot 尺寸使用 spot 精度和 base token 单位", () => {
    const spotMarket = new SpotMarket({
      name: "HYPE",
      tokenIdx: 1105,
      assetIndex: 1035,
      wsCoin: "@1035",
      szDecimals: 2,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
      isCanonical: false,
      isStrict: false,
    });
    spotSessions = [
      {
        chaseId: "chase-spot-1",
        market: spotMarket,
        side: "buy",
        totalSize: "3.9",
        remainingSize: "2.8",
        filledNotional: "11",
        reduceOnly: false,
        boundaryPrice: null,
        currentLeg: null,
        createdAt: 1_000,
        status: "active",
      },
    ];

    render(<ChaseHarness />);

    expect(screen.getByText("3.90 HYPE")).toBeTruthy();
    expect(screen.getByText("1.10 HYPE")).toBeTruthy();
  });

  it("History 使用官方列展示 Finished、Terminated 与可信运行时长", () => {
    sessions = [
      {
        chaseId: "chase-00000009",
        market,
        side: "sell",
        totalSize: "0.5",
        remainingSize: "0",
        filledNotional: "25000",
        reduceOnly: true,
        boundaryPrice: null,
        currentLeg: null,
        createdAt: 1_787_000_123_000,
        endedAt: 1_787_000_191_000,
        status: "completed",
      },
      {
        chaseId: "chase-00000010",
        market,
        side: "buy",
        totalSize: "0.25",
        remainingSize: "0.15",
        filledNotional: "200",
        reduceOnly: false,
        boundaryPrice: null,
        currentLeg: null,
        createdAt: 1_787_000_123_000,
        status: "stopped",
      },
    ];
    render(<ChaseHarness />);

    fireEvent.mouseDown(screen.getByTestId("chase-history-tab"));
    const historyPanel = within(screen.getByTestId("chase-history-panel"));
    expect(historyPanel.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Time",
      "Market",
      "Total Size",
      "Executed Size",
      "Average Price",
      "Total Runtime",
      "Reduce Only",
      "Status",
    ]);
    expect(historyPanel.getByText("00:01:08")).toBeTruthy();
    expect(historyPanel.getByText("Finished")).toBeTruthy();
    expect(historyPanel.getByText("Terminated")).toBeTruthy();
    expect(historyPanel.getByText("--")).toBeTruthy();
    expect(historyPanel.queryByText("Last Fill Time")).toBeNull();
    expect(screen.queryByTestId("chase-terminate-btn")).toBeNull();
  });
});

// @vitest-environment jsdom
import { useState, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type TwapOrder } from "@sigla/perps";
import { createTestPerpsRuntime, Fill, PerpMarket } from "@sigla/perps/testing";
import { type AccountActivityMarketFilter, type AccountActivityOrdering } from "@sigla/portfolio";
import { projectAccountTwap } from "@sigla/portfolio/shell";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  createTestSpotRuntime,
  SpotMarket,
  SpotTwapFill,
  SpotTwapOrder,
} from "@sigla/spot/testing";

import {
  render as renderWithI18n,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import type { AccountActivityTwapData } from "../accountActivityData";
import { accountActivityTableSorting } from "../accountActivitySorting";
import type { AccountActivityTwapSubTab } from "../useAccountActivityViewState";
import { buildTwapActivityRows } from "./twap/twapActivityRows";
import { TwapView } from "./TwapView";

// perps / spot 终止走真 `useTerminate*TwapActions`（fake runtime + 测试 signer），断言落在 SDK 写口。
const twapCancel = vi.fn();

const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const spotMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "@0",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});
let spotMarketsForTest = [spotMarket];
let perpLoading = false;
let spotLoading = false;
const perpTwap = {
  coin: "ETH",
  side: "buy",
  size: new BigNumber("1"),
  executedSize: new BigNumber("0.5"),
  executedNotional: new BigNumber("1500"),
  totalMinutes: 30,
  randomize: false,
  reduceOnly: false,
  startTime: 1_700_000_000_000,
  createdTime: 1_700_000_000_000,
  status: "activated",
  twapId: 7,
  isBuy: true,
  hasExecution: true,
  averagePrice: new BigNumber(3000),
  statusLabel: "Activated",
  isWaitingForTrigger: false,
} satisfies TwapOrder;
const spotTwap = new SpotTwapOrder({
  coin: "@0",
  side: "sell",
  size: "10",
  executedSize: "2",
  executedNotional: "1",
  totalMinutes: 10,
  randomize: true,
  startTime: 1_700_000_100_000,
  createdTime: 1_700_000_100_000,
  status: "activated",
  twapId: 8,
});
const perpFill = new Fill({
  oid: 1,
  tid: 11,
  coin: "ETH",
  side: "buy",
  price: "3000",
  size: "0.5",
  timestamp: 1_700_000_200_000,
  fee: "0.1",
  builderFee: "0.04",
  closedPnl: "0",
  hash: "0x0",
});
const spotFill = new SpotTwapFill({
  twapId: 8,
  tid: 12,
  oid: 2,
  coin: "@0",
  side: "sell",
  px: "0.5",
  sz: "2",
  timestamp: 1_700_000_300_000,
  fee: "0.01",
  feeToken: "USDC",
  hash: "0x0",
});

/**
 * perps / spot 写动作 hook 跑真实现：平台 + fake perps / spot runtime 内联在调用点（不抽包装组件，React Compiler 会 memo 子元素）。
 * 账户走 `TestAccountProvider`（Ready + 预置 signer）+ 真 `TradingWriteIntentProvider`，写门由真折叠核裁决。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
        ]}
      >
        <TestAccountProvider signer={createTestTradingSigner({ exchange: { twapCancel } })}>
          <TradingWriteIntentProvider renderExplainer={() => null}>{ui}</TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

/** 与 AccountActivityView 同一条管线：注入读模型 → join 市场 → 筛选投影 → 子表渲染。 */
function TwapHarness({
  market = "all",
  onClearFilters = vi.fn(),
}: {
  readonly market?: AccountActivityMarketFilter;
  readonly onClearFilters?: () => void;
}): React.ReactElement {
  const [active, setActive] = useState<AccountActivityOrdering | null>(null);
  const [history, setHistory] = useState<AccountActivityOrdering | null>(null);
  const [fills, setFills] = useState<AccountActivityOrdering | null>(null);
  const [subTab, setSubTab] = useState<AccountActivityTwapSubTab>("active");
  const data: AccountActivityTwapData = {
    active: { perp: [perpTwap], spot: [spotTwap], isLoading: perpLoading || spotLoading },
    history: { perp: [perpTwap], spot: [spotTwap], isLoading: perpLoading || spotLoading },
    fills: { perp: [perpFill], spot: [spotFill], isLoading: perpLoading || spotLoading },
  };
  const projection = projectAccountTwap(
    buildTwapActivityRows(data, {
      perpByCoin: new Map([["ETH", perpMarket]]),
      spotMarkets: spotMarketsForTest,
    }),
    { ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.twap, market },
    undefined,
  );
  return (
    <TwapView
      projection={projection}
      subTab={subTab}
      onSubTabChange={setSubTab}
      data={data}
      onClearFilters={onClearFilters}
      sorting={{
        active: accountActivityTableSorting("twapActive", active, setActive),
        history: accountActivityTableSorting("twapHistory", history, setHistory),
        fills: accountActivityTableSorting("twapFills", fills, setFills),
      }}
    />
  );
}

/** 某子表各行 Market 列文本（行序）。 */
function marketColumn(testId: string): string[] {
  return within(screen.getByTestId(testId))
    .getAllByRole("row")
    .slice(1)
    .map(
      (row) =>
        within(row).getAllByRole("cell")[testId === "twap-active-table" ? 0 : 1]?.textContent ?? "",
    );
}

function ariaSort(testId: string, header: string): string | null {
  return within(screen.getByTestId(testId))
    .getByRole("columnheader", { name: header })
    .getAttribute("aria-sort");
}

describe("TwapView 统一账户数据", () => {
  beforeEach(() => {
    spotMarketsForTest = [spotMarket];
    perpLoading = false;
    spotLoading = false;
    twapCancel.mockReset().mockResolvedValue(undefined);
  });

  it("Active、History 与 Fill History 在同一张表保留 spot/perp 行", async () => {
    const user = userEvent.setup();
    render(<TwapHarness />);

    expect(marketColumn("twap-active-table")).toContain("ETH");
    expect(screen.getByTestId("twap-active-table").textContent).toContain("PURR/USDC");
    const spotRow = screen.getByText("PURR/USDC").closest("tr");
    expect(spotRow).not.toBeNull();
    await user.click(within(spotRow!).getByRole("button", { name: "Terminate" }));
    // asset identity = 10000 + spot assetIndex（与提交同源）+ 权威 twapId。
    await waitFor(() => expect(twapCancel).toHaveBeenCalledWith({ a: 10_000, t: 8 }));

    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(marketColumn("twap-hist-table")).toContain("ETH");
    expect(screen.getByTestId("twap-hist-table").textContent).toContain("PURR/USDC");

    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    const fillTable = screen.getByTestId("twap-fill-table");
    expect(marketColumn("twap-fill-table")).toContain("ETH");
    expect(screen.getByTestId("twap-fill-table").textContent).toContain("PURR/USDC");
    expect(fillTable.textContent).toContain("0.10USDC");
    expect(fillTable.textContent).not.toContain("0.14USDC");
  });

  it("spot 市场元数据短暂缺失时仍保留协议 coin 对应的行", async () => {
    const user = userEvent.setup();
    spotMarketsForTest = [];
    render(<TwapHarness />);

    const activeSpotRow = within(screen.getByTestId("twap-active-table"))
      .getAllByTestId("twap-active-coin")
      .find((cell) => cell.textContent === "@0")
      ?.closest("tr");
    expect(activeSpotRow).not.toBeNull();
    expect(
      (
        within(activeSpotRow!).getByRole("button", {
          name: "Terminate",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByTestId("twap-hist-table").textContent).toContain("@0");

    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    expect(screen.getByTestId("twap-fill-table").textContent).toContain("@0");
  });

  it("一侧仍在加载时先展示另一侧已到的行", async () => {
    const user = userEvent.setup();
    spotLoading = true;
    render(<TwapHarness />);

    expect(marketColumn("twap-active-table")).toContain("ETH");

    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(marketColumn("twap-hist-table")).toContain("ETH");

    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    expect(marketColumn("twap-fill-table")).toContain("ETH");
  });

  it("三子表各有默认降序列并高亮：Active = Size、History / Fill History = Time", async () => {
    const user = userEvent.setup();
    render(<TwapHarness />);

    // spot 10 PURR > perp 1 ETH
    expect(marketColumn("twap-active-table")).toEqual(["PURR/USDC", "ETH"]);
    expect(ariaSort("twap-active-table", "Size")).toBe("descending");

    await user.click(screen.getByRole("tab", { name: "History" }));
    // spot 创建更晚
    expect(marketColumn("twap-hist-table")).toEqual(["PURR/USDC", "ETH"]);
    expect(ariaSort("twap-hist-table", "Time")).toBe("descending");

    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    expect(marketColumn("twap-fill-table")).toEqual(["PURR/USDC", "ETH"]);
    expect(ariaSort("twap-fill-table", "Time")).toBe("descending");
  });

  it("点列头两态切换（新列从升序起，同列升 ↔ 降）；Active 的 Reduce Only / Terminate 不可排", async () => {
    const user = userEvent.setup();
    render(<TwapHarness />);

    await user.click(screen.getByTestId("sort-size"));
    expect(marketColumn("twap-active-table")).toEqual(["ETH", "PURR/USDC"]);
    expect(ariaSort("twap-active-table", "Size")).toBe("ascending");
    await user.click(screen.getByTestId("sort-size"));
    expect(marketColumn("twap-active-table")).toEqual(["PURR/USDC", "ETH"]);
    expect(ariaSort("twap-active-table", "Size")).toBe("descending");

    const table = within(screen.getByTestId("twap-active-table"));
    expect(
      within(table.getByRole("columnheader", { name: "Reduce Only" })).queryByRole("button"),
    ).toBeNull();
    expect(table.getByRole("columnheader", { name: "Terminate" }).getAttribute("aria-sort")).toBe(
      null,
    );

    await user.click(screen.getByRole("tab", { name: "History" }));
    await user.click(screen.getByTestId("sort-market"));
    expect(marketColumn("twap-hist-table")).toEqual(["ETH", "PURR/USDC"]);
  });

  it("有记录但被筛光的子表给出清除筛选入口，而不是空态文案", async () => {
    const user = userEvent.setup();
    const onClearFilters = vi.fn();
    render(<TwapHarness market="market:perp:BTC" onClearFilters={onClearFilters} />);

    expect(screen.queryByTestId("twap-active-empty")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    expect(screen.queryByTestId("twap-fill-empty")).toBeNull();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });
});

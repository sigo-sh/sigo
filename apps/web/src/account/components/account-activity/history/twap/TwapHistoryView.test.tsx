// @vitest-environment jsdom
/**
 * TWAP History 对齐官方（`docs/spikes/hl-account-panel-columns/FINDINGS.md`「TWAP」）：
 * 列序、`HH:MM:SS` 的 Total Runtime（已结束取实际运行时长）、Trigger / Max-Min 价、价格保留尾零。
 * market 用真 PerpMarket / SpotMarket——价格格式正是被测对象，替身自带口径就等于没测。
 */
import { afterEach, describe, expect, it } from "vitest";

import { PerpMarket, twapOrderFromHistoryEntry } from "@sigla/perps/testing";
import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import { SpotMarket, SpotTwapOrder } from "@sigla/spot/testing";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { buildTwapActivityRows } from "./twapActivityRows";
import { TwapHistoryView } from "./TwapHistoryView";

/** 宿主给的有效排序 = 表默认（Time 降序）；本文件不测点列头。 */
const DEFAULT_SORTING = {
  ordering: ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.twapHistory,
  onOrderingChange: () => undefined,
};

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const purrMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "PURR/USDC",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: true,
  isStrict: false,
});

const START = 1_789_000_000_000;

/** 官方样例：0.3 ETH 终止于 68 秒后，成交 0.0818 @ 2,433.0。 */
const terminated = twapOrderFromHistoryEntry({
  time: START + 68_000,
  status: "terminated",
  twapId: 1,
  state: {
    coin: "ETH",
    side: "buy",
    sz: "0.3",
    executedSz: "0.0818",
    executedNtl: "199.0194",
    minutes: 5,
    randomize: false,
    reduceOnly: false,
    timestamp: START,
    triggerPx: "2800",
  },
});

/** 尚在运行的历史条目：Total Runtime 取设定总时长。 */
const activated = twapOrderFromHistoryEntry({
  time: START - 10_000,
  status: "activated",
  twapId: 2,
  state: {
    coin: "ETH",
    side: "sell",
    sz: "1",
    executedSz: "0",
    executedNtl: "0",
    minutes: 90,
    randomize: true,
    reduceOnly: true,
    timestamp: START - 20_000,
  },
});

const spot = new SpotTwapOrder({
  coin: "PURR/USDC",
  side: "sell",
  size: "10",
  executedSize: "3",
  executedNotional: "13.8756",
  totalMinutes: 10,
  randomize: false,
  startTime: START - 40_000,
  createdTime: START - 30_000,
  status: "finished",
  twapId: 3,
});

/** 与 AccountActivityView 同一条管线：注入读模型 → join 市场（真 hook）→ 子表渲染。 */
function HistoryHarness(): React.ReactElement {
  const rows = buildTwapActivityRows(
    {
      active: { perp: [], spot: [], isLoading: false },
      history: { perp: [terminated, activated], spot: [spot], isLoading: false },
      fills: { perp: [], spot: [], isLoading: false },
    },
    {
      perpByCoin: new Map([["ETH", ethMarket]]),
      spotMarkets: [purrMarket],
    },
  );
  return <TwapHistoryView rows={rows.history} isLoading={false} {...DEFAULT_SORTING} />;
}

function renderHistory(): void {
  render(<HistoryHarness />);
}

function rowCells(market: string): string[] {
  const row = screen
    .getAllByRole("row")
    .slice(1)
    .find((candidate) => candidate.textContent?.includes(market));
  if (!row) throw new Error(`缺 ${market} 行`);
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent ?? "");
}

afterEach(cleanup);

describe("TwapHistoryView", () => {
  it("列序对齐官方：Total Runtime 与 Reduce Only 之间是 Trigger Price / Max/Min Price", () => {
    renderHistory();

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Time",
      "Market",
      "Total Size",
      "Executed Size",
      "Average Price",
      "Total Runtime",
      "Trigger Price",
      "Max/Min Price",
      "Reduce Only",
      "Randomize",
      "Status",
    ]);
  });

  it("终止单印实际运行时长 HH:MM:SS，价格保留官方尾零，无止价印 --", () => {
    renderHistory();

    const cells = rowCells("Terminated");
    expect(cells.slice(1, 11)).toEqual([
      "ETH",
      "0.3000ETH",
      "0.0818ETH",
      "2,433.0",
      "00:01:08",
      "2,800.0",
      "--",
      "No",
      "No",
      "Terminated",
    ]);
  });

  it("未结束的条目取设定总时长；spot 读模型不发布触发价 / 价格边界", () => {
    renderHistory();

    expect(rowCells("Activated")[5]).toBe("01:30:00");
    const spotCells = rowCells("PURR/USDC");
    // spot 已结束：实际运行 10 秒
    expect(spotCells[5]).toBe("00:00:10");
    expect(spotCells[6]).toBe("--");
    expect(spotCells[7]).toBe("--");
  });

  it("缺省按 Time 降序并高亮该列", () => {
    renderHistory();

    expect(
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[10]?.textContent),
    ).toEqual(["Terminated", "Activated", "Finished"]);
    expect(screen.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("无历史：11 列表头与默认排序高亮照出（官方），空态在表头下跨全列", () => {
    render(<TwapHistoryView rows={[]} isLoading={false} {...DEFAULT_SORTING} />);

    expect(screen.getAllByRole("columnheader")).toHaveLength(11);
    expect(screen.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    const empty = screen.getByTestId("twap-hist-empty");
    expect(empty.textContent).toBe("No TWAPs Yet");
    expect(empty.closest("td")?.colSpan).toBe(11);
  });
});

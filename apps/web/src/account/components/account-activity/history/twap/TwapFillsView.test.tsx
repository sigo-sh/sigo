// @vitest-environment jsdom
/**
 * TwapFillsView 的 perp 子单展示口径：Trade Value / Fee / Closed PNL 走官方展示口径
 * （HALF_UP，SIGLA-726）。行经与 AccountActivityView 同一条管线（注入读模型 → join 市场）构造，
 * market 用真 PerpMarket——舍位规则正是被测对象，替身自带口径就等于没测。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { type FillFields } from "@sigla/perps";
import { Fill, PerpMarket } from "@sigla/perps/testing";
import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { act, cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { buildTwapActivityRows } from "./twapActivityRows";
import { TwapFillsView } from "./TwapFillsView";

// uikit Table 用 useIsMobile → window.matchMedia（jsdom 无，需 stub）。
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function FillsHarness({ fills }: { readonly fills: ReadonlyArray<Fill> }): React.ReactElement {
  const rows = buildTwapActivityRows(
    {
      active: { perp: [], spot: [], isLoading: false },
      history: { perp: [], spot: [], isLoading: false },
      fills: { perp: fills, spot: [], isLoading: false },
    },
    {
      perpByCoin: new Map([["ETH", ETH]]),
      spotMarkets: [],
    },
  );
  return (
    <TwapFillsView
      rows={rows.fills}
      isLoading={false}
      ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.twapFills}
      onOrderingChange={() => undefined}
    />
  );
}

const TWAP_HASH = `0x${"0".repeat(64)}`;

function fill(overrides: Partial<FillFields> = {}): Fill {
  return new Fill({
    oid: 1,
    tid: 100,
    coin: "ETH",
    side: "sell",
    price: "3412.71733",
    size: "1",
    timestamp: new Date(2026, 5, 10, 15, 12, 42).getTime(),
    dir: "Close Long",
    fee: "3.012384",
    closedPnl: "0.78414",
    hash: TWAP_HASH,
    ...overrides,
  });
}

describe("TwapFillsView", () => {
  afterEach(cleanup);

  it("无子单成交 → 8 列表头照出（官方），空态在表头下跨全列", () => {
    render(<FillsHarness fills={[]} />);
    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
    expect(screen.getByTestId("twap-fill-empty").closest("td")?.colSpan).toBe(8);
  });

  it("Price 保留官方尾零（2,433.0）", () => {
    render(<FillsHarness fills={[fill({ price: "2433" })]} />);
    expect(screen.getByText("2,433.0")).toBeTruthy();
  });

  // SIGLA-726：三列此前走 FLOOR，半位恒比官方小一分。
  it("Trade Value / Fee / Closed PNL 半位按官方 HALF_UP 渲染", () => {
    render(
      <FillsHarness
        fills={[
          fill(),
          fill({
            tid: 101,
            timestamp: new Date(2026, 5, 10, 15, 10, 0).getTime(),
            dir: "Open Short",
            fee: "0.226708",
            closedPnl: "0",
          }),
        ]}
      />,
    );
    // 行按 timestamp 倒序：第 1 行 = Close Long（closedPnl 0.78414），第 2 行 = Open Short。
    const [closeRow, openRow] = screen.getAllByRole("row").slice(1);
    // Trade Value 3412.717330 → 官方 3,412.72（FLOOR 会渲 3,412.71）
    expect(closeRow?.textContent).toContain("3,412.72");
    // fee 3.012384 → 3.01；净 PNL 0.78414 − 3.012384 = −2.228244 → 官方 -2.23
    expect(closeRow?.textContent).toContain("-2.23");
    // fee 0.226708 → 官方 0.23（FLOOR 会渲 0.22）；净 PNL −0.226708 → 官方 -0.23
    const openCells = Array.from(openRow?.querySelectorAll("td") ?? []).map((td) =>
      td.textContent?.trim(),
    );
    expect(openCells[6]).toBe("0.23USDC");
    expect(openCells[7]).toBe("-0.23USDC");
  });
});

describe("TwapFillsView Hide Balances（SIGLA-1036）", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  const rowCells = (): string[] =>
    Array.from(screen.getAllByRole("row")[1]?.querySelectorAll("td") ?? []).map(
      (td) => td.textContent?.trim() ?? "",
    );

  it("开：Trade Value / Fee / Closed PNL 打码、去涨跌色；Price / Size 不遮。关：原样", () => {
    render(<FillsHarness fills={[fill()]} />);
    expect(rowCells()[5]).toBe("3,412.72USDC");
    cleanup();

    act(() => setHideBalances(true));
    render(<FillsHarness fills={[fill()]} />);
    const cells = rowCells();
    expect(cells[3]).toBe("3,412.7");
    expect(cells[4]).toBe("1.0000ETH");
    expect(cells.slice(5)).toEqual([BALANCE_MASK, BALANCE_MASK, BALANCE_MASK]);
    const moneyCells = Array.from(
      screen.getAllByRole("row")[1]?.querySelectorAll("td") ?? [],
    ).slice(5);
    for (const cell of moneyCells) expect(cell.innerHTML).not.toMatch(/text-(long|short)/);
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PortfolioInterestActivityRow, PortfolioTransferActivityRow } from "@sigla/portfolio";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";
import { downloadCsv } from "@sigla/uikit/lib/csv";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { portfolioLedgerTabs } from "./PortfolioLedgerTabs";

vi.mock("@sigla/uikit/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/lib/csv")>()),
  downloadCsv: vi.fn(),
}));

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

const interest: PortfolioInterestActivityRow = {
  id: "i1",
  time: "2026-10-01 08:00",
  token: "USDC",
  paid: "-0.12 USDC",
  paidTone: "down",
  earned: "0.34 USDC",
  earnedTone: "up",
  earnedValue: "+0.34",
};

const transfer: PortfolioTransferActivityRow = {
  id: "t1",
  time: "2026-10-01 09:00",
  status: "Completed",
  statusTone: "up",
  action: "deposit",
  actionKind: "deposit",
  source: "arbitrum",
  destination: "trading",
  counterpartyAddress: null,
  valueChange: "+500 USDC",
  valueChangeTone: "up",
  fee: "1.00 USDC",
  hash: `0x${"1".repeat(64)}`,
  hasExplorerLink: true,
  bridgeExplorerTxUrl: null,
  valueChangeValue: "+500",
  valueChangeAsset: "USDC",
  feeValue: "1",
  feeAsset: "USDC",
};

function renderTab(value: "interest" | "deposits-withdrawals"): HTMLElement {
  const tabs = portfolioLedgerTabs({
    interest: [interest],
    transfers: [transfer],
    state: { isLoading: false, isError: false },
  });
  render(<>{tabs.find((tab) => tab.value === value)?.content}</>);
  return screen.getAllByRole("row")[1]!;
}

const texts = (row: HTMLElement): string[] =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent ?? "");

describe("Portfolio ledger tabs 列头（SIGLA-1288）", () => {
  afterEach(cleanup);

  it("Interest 第二列列头是 Asset（官方与站内 /earn 同口径，不是稿的 Token）", () => {
    renderTab("interest");
    expect(screen.getAllByRole("columnheader")[1]!.textContent).toBe("Asset");
    expect(screen.queryByRole("columnheader", { name: "Token" })).toBeNull();
  });
});

describe("Portfolio ledger tabs × Hide Balances（SIGLA-1036）", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  it("Interest：关时原样；开时 Paid / Earned 打码且去涨跌色", () => {
    expect(texts(renderTab("interest")).slice(2)).toEqual(["-0.12 USDC", "0.34 USDC"]);
    cleanup();

    act(() => setHideBalances(true));
    const row = renderTab("interest");
    expect(texts(row)).toEqual(["2026-10-01 08:00", "USDC", BALANCE_MASK, BALANCE_MASK]);
    expect(row.innerHTML).not.toMatch(/text-(long|short)/);
  });

  it("Deposits & Withdrawals：开时 Account Value Change / Fee 打码且去涨跌色，其余列照出", () => {
    act(() => setHideBalances(true));
    const row = renderTab("deposits-withdrawals");
    expect(texts(row).slice(2)).toEqual([
      "Deposit",
      "Arbitrum",
      "Trading Account",
      BALANCE_MASK,
      BALANCE_MASK,
    ]);
    expect(within(row).getAllByRole("cell")[5]!.className).not.toMatch(/text-(long|short)/);
  });
});

/** 30 行按时间新→旧（index 0 最新），镜像 headless 投影给定的顺序假设。 */
function interestRows(count: number): PortfolioInterestActivityRow[] {
  return Array.from({ length: count }, (_, i) => ({
    ...interest,
    id: `i${String(i)}`,
    time: `2026-10-${String(30 - i).padStart(2, "0")} 08:00`,
  }));
}

function renderInterestRows(rows: readonly PortfolioInterestActivityRow[]): void {
  const tabs = portfolioLedgerTabs({
    interest: rows,
    transfers: [],
    state: { isLoading: false, isError: false },
  });
  render(<>{tabs.find((tab) => tab.value === "interest")?.content}</>);
}

describe("Portfolio ledger tabs 全量分页 / 排序 / CSV 导出（SIGLA-1287）", () => {
  afterEach(cleanup);

  it("超过 25 行出现「x-y of N」分页器，点 Next 翻到下一页", () => {
    renderInterestRows(interestRows(30));

    expect(screen.getByTestId("portfolio-interest-pager-range").textContent).toBe("1-25 of 30");
    fireEvent.click(screen.getByTestId("portfolio-interest-pager-next"));
    expect(screen.getByTestId("portfolio-interest-pager-range").textContent).toBe("26-30 of 30");
  });

  it("点 Time 表头切换升序：首行从最新翻到最旧", () => {
    const rows = interestRows(3);
    renderInterestRows(rows);
    expect(screen.getAllByRole("row")[1]!.textContent).toContain(rows[0]!.time);

    fireEvent.click(screen.getAllByRole("columnheader")[0]!);

    expect(screen.getAllByRole("row")[1]!.textContent).toContain(rows[2]!.time);
  });

  it("点 Export as CSV 下载全量（非仅当前页），文件名带 borrow_lend_interest 前缀", () => {
    renderInterestRows(interestRows(30));

    fireEvent.click(screen.getByText("Export as CSV"));

    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [content, fileName] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(content.split("\n")).toHaveLength(31); // BOM 表头行 + 30 行全量，不是分页后的 25 行
    expect(fileName).toMatch(/^borrow_lend_interest_\d{8}-\d{6}\.csv$/);
  });

  it("无数据时不出分页器与 Export 链接", () => {
    renderInterestRows([]);

    expect(screen.queryByTestId("portfolio-interest-pager")).toBeNull();
    expect(screen.queryByText("Export as CSV")).toBeNull();
  });
});

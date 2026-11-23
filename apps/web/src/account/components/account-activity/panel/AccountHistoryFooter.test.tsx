// @vitest-environment jsdom
/**
 * 历史表底部链接（官方实测见 FINDINGS「Trade History」「Funding History」「Order History」「导出」）：
 * 哪张表出哪几个、View All 只交易页给、Export 直接下载 + toast、Export More 新窗口外链。
 */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { AccountHistoryFooter } from "./AccountHistoryFooter";

const downloadCsvMock = vi.hoisted(() => vi.fn());
const toastSuccessMock = vi.hoisted(() => vi.fn());

vi.mock("@sigla/uikit/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/lib/csv")>()),
  downloadCsv: downloadCsvMock,
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: { success: toastSuccessMock } }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    search,
    children,
    to: _to,
    ...rest
  }: {
    readonly to: string;
    readonly params: { readonly locale: string };
    readonly search: { readonly tab: string };
    readonly children: ReactNode;
  }) => (
    <a href={`/${params.locale}/portfolio?tab=${search.tab}`} {...rest}>
      {children}
    </a>
  ),
}));

const TRADE_PAGE = { viewAll: true, export: true } as const;
const PORTFOLIO_PAGE = { viewAll: false, export: true } as const;

afterEach(() => {
  cleanup();
  downloadCsvMock.mockReset();
  toastSuccessMock.mockReset();
});

describe("AccountHistoryFooter", () => {
  it("Trade History（交易页）：View All → Export as CSV → Export More，官方顺序", () => {
    render(<AccountHistoryFooter links={TRADE_PAGE} table="tradeHistory" exportRows={() => []} />);

    const footer = screen.getByTestId("account-history-footer");
    expect(Array.from(footer.children).map((child) => child.textContent)).toEqual([
      "View All",
      "Export as CSV",
      "Export More",
    ]);
    expect(screen.getByRole("link", { name: "View All" }).getAttribute("href")).toBe(
      "/en-US/portfolio?tab=trade-history",
    );
    const exportMore = screen.getByRole("link", { name: "Export More" });
    expect(exportMore.getAttribute("href")).toBe(
      "https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data",
    );
    expect(exportMore.getAttribute("target")).toBe("_blank");
    expect(exportMore.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("Export as CSV：点击时才取导出行，直接下载（无弹窗）并 toast", () => {
    const exportRows = vi.fn(() => []);
    render(
      <AccountHistoryFooter links={TRADE_PAGE} table="tradeHistory" exportRows={exportRows} />,
    );
    expect(exportRows).not.toHaveBeenCalled();

    screen.getByRole("button", { name: "Export as CSV" }).click();

    expect(exportRows).toHaveBeenCalledOnce();
    expect(downloadCsvMock).toHaveBeenCalledOnce();
    const [content, fileName] = downloadCsvMock.mock.calls[0] as [string, string];
    // 前补 UTF-8 BOM：Excel 打开中文表头不乱码。
    expect(content).toBe("\uFEFFTime,Market,Direction,Price,Size,Trade Value,Fee,Closed PNL");
    expect(fileName).toMatch(/^trade_history_\d{8}-\d{6}\.csv$/);
    expect(toastSuccessMock).toHaveBeenCalledWith("Exported to CSV");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Funding History：View All + Export as CSV，没有 Export More", () => {
    render(
      <AccountHistoryFooter links={TRADE_PAGE} table="fundingHistory" exportRows={() => []} />,
    );

    expect(screen.getByRole("link", { name: "View All" }).getAttribute("href")).toBe(
      "/en-US/portfolio?tab=funding-history",
    );
    expect(screen.queryByRole("link", { name: "Export More" })).toBeNull();

    screen.getByRole("button", { name: "Export as CSV" }).click();

    const [content, fileName] = downloadCsvMock.mock.calls[0] as [string, string];
    expect(content).toBe("\uFEFFTime,Market,Size,Side,Payment,Rate");
    expect(fileName).toMatch(/^funding_history_\d{8}-\d{6}\.csv$/);
  });

  it("Order History：只有 View All（交易页）", () => {
    render(<AccountHistoryFooter links={TRADE_PAGE} table="orderHistory" />);

    expect(screen.getByRole("link", { name: "View All" }).getAttribute("href")).toBe(
      "/en-US/portfolio?tab=order-history",
    );
    expect(screen.queryByRole("button", { name: "Export as CSV" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Export More" })).toBeNull();
  });

  it("Portfolio 页：不出 View All，Export 照出；Order History 整行不渲染", () => {
    const { unmount } = render(
      <AccountHistoryFooter links={PORTFOLIO_PAGE} table="tradeHistory" exportRows={() => []} />,
    );

    expect(screen.queryByRole("link", { name: "View All" })).toBeNull();
    expect(screen.getByRole("button", { name: "Export as CSV" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Export More" })).toBeTruthy();
    unmount();

    render(<AccountHistoryFooter links={PORTFOLIO_PAGE} table="orderHistory" />);
    expect(screen.queryByTestId("account-history-footer")).toBeNull();
  });
});

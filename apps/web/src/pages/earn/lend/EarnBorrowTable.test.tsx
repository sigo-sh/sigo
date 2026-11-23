import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, vi } from "vitest";

import type { BorrowTableColumn, BorrowTableRow } from "@sigla/lending";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { EarnBorrowTable } from "./EarnBorrowTable";

const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => viewport.mobile }));
vi.mock("@sigla/uikit/hooks/use-media-query", () => ({ useMediaQuery: () => viewport.mobile }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
  }: {
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
  }) => <a href={`/${params.locale}/trade/${params._splat}`}>{children}</a>,
}));

const COLUMNS: ReadonlyArray<BorrowTableColumn> = [
  "asset",
  "ltv",
  "apy",
  "oraclePrice",
  "yourBorrowed",
  "yourInterestOwed",
  "totalBorrowed",
  "action",
];
const PM_COLUMNS = COLUMNS.filter((column) => column !== "yourInterestOwed");

function row(
  fields: Pick<BorrowTableRow, "token" | "asset" | "quantityDecimals"> & Partial<BorrowTableRow>,
): BorrowTableRow {
  return {
    role: "quote",
    szDecimals: fields.quantityDecimals,
    weiDecimals: 8,
    ltv: new BigNumber(0),
    apy: new BigNumber("0.05"),
    oraclePrice: new BigNumber(1),
    yourBorrowed: new BigNumber(0),
    yourBorrowedUsd: new BigNumber(0),
    yourInterestOwed: new BigNumber(0),
    totalBorrowed: new BigNumber("1234.5678"),
    maxBorrow: new BigNumber(0),
    actions: {
      borrow: { enabled: false, reason: "noCollateralSupply" },
      repay: { enabled: false, reason: "noBorrows" },
    },
    ...fields,
    reserveOrder: fields.reserveOrder ?? fields.token,
  };
}

const rows: ReadonlyArray<BorrowTableRow> = [
  row({ token: 0, asset: "USDC", quantityDecimals: 2 }),
  row({
    token: 268,
    asset: "USDT0",
    quantityDecimals: 2,
    yourBorrowed: new BigNumber("10.009"),
    yourInterestOwed: new BigNumber("0.0091"),
    actions: {
      borrow: { enabled: true },
      repay: { enabled: true, route: "borrowLend" },
    },
  }),
];

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

describe("EarnBorrowTable", () => {
  it("八列按官方序；LTV 纯 N/A；数量按 quantityDecimals 向下截断", () => {
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} />);
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Asset",
      "LTV",
      "APY",
      "Oracle Price",
      "Your Borrowed",
      "Your Interest Owed",
      "Total Borrowed",
      "Action",
    ]);
    const usdt = screen.getByRole("row", { name: /USDT0/ });
    expect(usdt.textContent).toContain("N/A");
    expect(usdt.textContent).toContain("5.00%");
    expect(usdt.textContent).toContain("10.00 USDT0");
    expect(usdt.textContent).toContain("1,234.56 USDT0");
  });

  it("PM 列集隐藏 Your Interest Owed", () => {
    render(<EarnBorrowTable rows={rows} columns={PM_COLUMNS} />);
    expect(screen.queryByRole("columnheader", { name: /Your Interest Owed/ })).toBeNull();
    expect(screen.getAllByRole("columnheader")).toHaveLength(7);
  });

  it("行内禁用原因挂官方 tooltip：无抵押不可借、无借款不可还", async () => {
    const user = userEvent.setup();
    render(
      <EarnBorrowTable
        rows={rows}
        columns={COLUMNS}
        actionsEnabled
        onBorrow={vi.fn()}
        onRepay={vi.fn()}
      />,
    );
    await user.hover(screen.getByTestId("repay-action-0").parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "You have no borrows to repay.",
    );
  });

  it("无抵押供给时行内 Borrow 显示官方原因", async () => {
    const user = userEvent.setup();
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} actionsEnabled onBorrow={vi.fn()} />);
    await user.hover(screen.getByTestId("borrow-action-0").parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Supply a supported collateral asset to borrow.",
    );
  });

  it("资格可用时按 numeric token 回调；未接线的动作恒置灰", async () => {
    const user = userEvent.setup();
    const onRepay = vi.fn();
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} actionsEnabled onRepay={onRepay} />);

    const usdt = screen.getByRole("row", { name: /USDT0/ });
    expect(
      (within(usdt).getByRole("button", { name: "Borrow USDT0" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(within(usdt).getByRole("button", { name: "Repay USDT0" }));
    expect(onRepay).toHaveBeenCalledExactlyOnceWith(268);
  });

  it("窄屏卡片字段集：APY / Your Borrowed / Oracle Price / Your Interest / Total Borrowed", () => {
    viewport.mobile = true;
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} />);
    const card = screen.getAllByTestId("borrow-asset")[0]!.closest("dl")!;
    expect(
      within(card)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["APY", "Your Borrowed", "Oracle Price", "Your Interest", "Total Borrowed"]);
  });

  it("卡片态默认展开，点 chevron 折叠到仅剩 APY / Your Borrowed", async () => {
    viewport.mobile = true;
    const user = userEvent.setup();
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} />);

    const card = screen.getAllByTestId("borrow-asset")[0]!.closest("dl")!;
    await user.click(within(card).getByRole("button", { name: "Collapse" }));

    expect(
      within(card)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["APY", "Your Borrowed"]);

    await user.click(within(card).getByRole("button", { name: "Expand" }));
    expect(
      within(card)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["APY", "Your Borrowed", "Oracle Price", "Your Interest", "Total Borrowed"]);
  });

  it("Collapse All / Expand All 只在卡片态出现，文案按折叠状态派生", async () => {
    const user = userEvent.setup();
    const desktop = render(<EarnBorrowTable rows={rows} columns={COLUMNS} />);
    expect(screen.queryByRole("button", { name: "Collapse All" })).toBeNull();
    desktop.unmount();

    viewport.mobile = true;
    render(<EarnBorrowTable rows={rows} columns={COLUMNS} />);
    await user.click(screen.getByRole("button", { name: "Collapse All" }));

    expect(screen.getAllByRole("button", { name: "Expand" })).toHaveLength(rows.length);
    expect(screen.getByRole("button", { name: "Expand All" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Expand All" }));
    expect(screen.getAllByRole("button", { name: "Collapse" })).toHaveLength(rows.length);
  });

  it("Oracle Price 同官方 toLocaleString：千分位 + 2 位", () => {
    render(
      <EarnBorrowTable
        rows={[
          row({
            token: 9,
            asset: "UBTC",
            quantityDecimals: 5,
            oraclePrice: new BigNumber("95000.125"),
          }),
        ]}
        columns={COLUMNS}
      />,
    );
    expect(screen.getByRole("row", { name: /UBTC/ }).textContent).toContain("$95,000.13");
  });
});

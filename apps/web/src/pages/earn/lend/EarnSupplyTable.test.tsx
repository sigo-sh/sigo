import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, vi } from "vitest";

import type { SupplyTableColumn, SupplyTableRow } from "@sigla/lending";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { EarnSupplyTable } from "./EarnSupplyTable";

const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => viewport.mobile }));
vi.mock("@sigla/uikit/hooks/use-media-query", () => ({ useMediaQuery: () => viewport.mobile }));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
    className,
  }: {
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
    readonly className?: string;
  }) => (
    <a href={`/${params.locale}/trade/${params._splat}`} className={className}>
      {children}
    </a>
  ),
}));

const ENABLED = { enabled: true } as const;
const COLUMNS: ReadonlyArray<SupplyTableColumn> = [
  "asset",
  "ltv",
  "apy",
  "oraclePrice",
  "liquidationPrice",
  "yourSupplied",
  "yourInterestEarned",
  "totalSupplied",
  "action",
];
const PM_COLUMNS = COLUMNS.filter((column) => column !== "yourInterestEarned");

function row(
  fields: Pick<SupplyTableRow, "token" | "asset" | "quantityDecimals"> & Partial<SupplyTableRow>,
): SupplyTableRow {
  return {
    role: "quote",
    szDecimals: fields.quantityDecimals,
    weiDecimals: 8,
    ltv: new BigNumber(0),
    apy: new BigNumber(0),
    oraclePrice: new BigNumber(1),
    liquidationPrice: { kind: "none" },
    yourSupplied: new BigNumber(0),
    yourSuppliedUsd: new BigNumber(0),
    yourInterestEarned: new BigNumber(0),
    totalSupplied: new BigNumber(0),
    availableToWithdraw: new BigNumber(0),
    actions: { supply: ENABLED, withdraw: ENABLED },
    supplyIntent: { kind: "supply", token: fields.token },
    withdrawIntent: { kind: "withdraw", token: fields.token },
    ...fields,
    reserveOrder: fields.reserveOrder ?? fields.token,
  };
}

const rows: ReadonlyArray<SupplyTableRow> = [
  row({
    token: 3,
    asset: "HORSE",
    quantityDecimals: 8,
    apy: new BigNumber("0.0062"),
    totalSupplied: new BigNumber("68795.27710503"),
  }),
  row({
    token: 1,
    asset: "HYPE",
    role: "collateral",
    quantityDecimals: 2,
    ltv: new BigNumber("0.5"),
    apy: new BigNumber("0.0013649629"),
    oraclePrice: new BigNumber("1.01"),
    liquidationPrice: { kind: "price", value: new BigNumber("0.812345") },
    yourSupplied: new BigNumber("10.00957972"),
    yourInterestEarned: "notApplicable",
    totalSupplied: new BigNumber("3888682.59205061"),
    actions: {
      supply: { enabled: false, reason: "noSpotAvailable" },
      withdraw: ENABLED,
    },
  }),
  row({
    token: 2,
    asset: "ZZZ",
    quantityDecimals: 4,
    oraclePrice: new BigNumber("0.8"),
    liquidationPrice: undefined,
    yourSupplied: undefined,
    yourInterestEarned: undefined,
    totalSupplied: new BigNumber("284426.9509952"),
  }),
];

afterEach(() => {
  cleanup();
  viewport.mobile = false;
});

describe("EarnSupplyTable", () => {
  it("按 projection 列序格式化：数量按 quantityDecimals 向下截断，清算价走 HL 价格规则", () => {
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);

    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Asset",
      "LTV",
      "APY",
      "Oracle Price",
      "Liquidation Price",
      "Your Supplied",
      "Your Interest Earned",
      "Total Supplied",
      "Action",
    ]);
    const horse = screen.getByRole("row", { name: /HORSE/ });
    expect(horse.textContent).toContain("N/A");
    expect(horse.textContent).toContain("0.62%");
    expect(horse.textContent).toContain("$1.00");
    expect(horse.textContent).toContain("68,795.27710503 HORSE");
    const hype = screen.getByRole("row", { name: /HYPE/ });
    expect(hype.textContent).toContain("10.00 HYPE");
    expect(hype.textContent).toContain("$0.8123");
    expect(screen.getByRole("row", { name: /ZZZ/ }).textContent).toContain("284,426.9509 ZZZ");
  });

  it("列集由 projection 决定：PM 列集不含 Interest Earned，切换不残留列", () => {
    const view = render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);
    view.rerender(<EarnSupplyTable rows={rows} columns={PM_COLUMNS} />);

    expect(screen.queryByRole("columnheader", { name: "Your Interest Earned" })).toBeNull();
    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
  });

  it("点击列头切换原值排序，unknown 始终落末尾", async () => {
    const user = userEvent.setup();
    render(<EarnSupplyTable rows={rows} columns={PM_COLUMNS} />);

    await user.click(screen.getByRole("button", { name: "Sort by Oracle Price" }));
    expect(screen.getAllByTestId("lending-asset").map((cell) => cell.textContent)).toEqual([
      "ZZZ",
      "HORSE",
      "HYPE",
    ]);
    await user.click(screen.getByRole("button", { name: "Sort by Your Supplied" }));
    expect(screen.getAllByTestId("lending-asset").map((cell) => cell.textContent)).toEqual([
      "HORSE",
      "HYPE",
      "ZZZ",
    ]);
  });

  it("签名门未开时 Supply/Withdraw 全部禁用，不触发写请求", () => {
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);

    const horse = screen.getByRole("row", { name: /HORSE/ });
    expect(
      (within(horse).getByRole("button", { name: "Supply HORSE" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (within(horse).getByRole("button", { name: "Withdraw HORSE" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(horse).getByRole("button", { name: "Supply HORSE" }).dataset["token"]).toBe("3");
  });

  it("签名门开启后按行资格置灰，可用动作只发布 numeric token intent", async () => {
    const user = userEvent.setup();
    const onSupply = vi.fn();
    const onWithdraw = vi.fn();
    render(
      <EarnSupplyTable
        rows={rows}
        columns={COLUMNS}
        actionsEnabled
        onSupply={onSupply}
        onWithdraw={onWithdraw}
      />,
    );

    const horse = screen.getByRole("row", { name: /HORSE/ });
    await user.click(within(horse).getByRole("button", { name: "Supply HORSE" }));
    await user.click(within(horse).getByRole("button", { name: "Withdraw HORSE" }));

    const hype = screen.getByRole("row", { name: /HYPE/ });
    expect(
      (within(hype).getByRole("button", { name: "Supply HYPE" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(within(hype).getByRole("button", { name: "Withdraw HYPE" }));

    expect(onSupply).toHaveBeenCalledExactlyOnceWith(3);
    expect(onWithdraw).toHaveBeenNthCalledWith(1, 3);
    expect(onWithdraw).toHaveBeenNthCalledWith(2, 1);
    expect(screen.getByTestId("withdraw-action-1").dataset["token"]).toBe("1");
  });

  it("资产名有 BASE/USDC 市场才跳 spot 交易页（ADR-0024 coin），否则纯文本", () => {
    render(
      <EarnSupplyTable
        rows={rows}
        columns={COLUMNS}
        tradeCoinFor={(token) => (token === 1 ? "HYPE/USDC" : undefined)}
      />,
    );
    const hype = screen.getByRole("row", { name: /HYPE/ });
    expect(within(hype).getByRole("link", { name: "HYPE" }).getAttribute("href")).toBe(
      "/en-US/trade/HYPE/USDC",
    );
    expect(within(screen.getByRole("row", { name: /HORSE/ })).queryByRole("link")).toBeNull();
  });

  it("Quote Reserve 的 LTV N/A 带官方说明「only borrowable」", async () => {
    const user = userEvent.setup();
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);
    await user.hover(within(screen.getByRole("row", { name: /HORSE/ })).getAllByText("N/A")[0]!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "This asset is only borrowable",
    );
  });

  it("Collateral Reserve 的利息 N/A 带官方说明「does not earn interest」", async () => {
    const user = userEvent.setup();
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);
    await user.hover(within(screen.getByRole("row", { name: /HYPE/ })).getByText("N/A"));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "This asset does not earn interest",
    );
  });

  it("Action 列也可排序（按资产名），PM 原因在行内禁用按钮上显示 tooltip", async () => {
    const user = userEvent.setup();
    const pmBlocked = { enabled: false, reason: "portfolioMarginManualLending" } as const;
    render(
      <EarnSupplyTable
        rows={rows.map((current) => ({
          ...current,
          actions: { supply: pmBlocked, withdraw: pmBlocked },
        }))}
        columns={PM_COLUMNS}
        actionsEnabled
        onSupply={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Sort by Action" }));
    await user.click(screen.getByRole("button", { name: "Sort by Action" }));
    expect(screen.getAllByTestId("lending-asset").map((cell) => cell.textContent)).toEqual([
      "ZZZ",
      "HYPE",
      "HORSE",
    ]);

    await user.hover(screen.getByTestId("supply-action-3").parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Manual supplying and withdrawing is disabled.",
    );
  });

  it("窄屏走 uikit Table 卡片：Collateral 与 Quote 各按官方 390px 字段集", () => {
    viewport.mobile = true;
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);

    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    const cards = screen.getAllByTestId("lending-asset").map((cell) => cell.closest("dl")!);
    const labels = (card: HTMLElement) =>
      within(card)
        .getAllByRole("term")
        .map((term) => term.textContent);
    // 默认 Asset 升序：HORSE（Quote）、HYPE（Collateral）、ZZZ（Quote）
    expect(labels(cards[0]!)).toEqual([
      "APY",
      "Your Supplied",
      "Oracle Price",
      "Your Interest Earned",
      "Total Supplied",
    ]);
    expect(labels(cards[1]!)).toEqual([
      "Liq. Price",
      "Your Supplied",
      "LTV",
      "Oracle Price",
      "Total Supplied",
    ]);
    expect(within(cards[1]!).getByRole("button", { name: "Withdraw HYPE" })).toBeTruthy();
  });

  it("窄屏 PM 卡片隐藏 Your Interest Earned", () => {
    viewport.mobile = true;
    render(<EarnSupplyTable rows={rows} columns={PM_COLUMNS} />);
    const horse = screen.getAllByTestId("lending-asset")[0]!.closest("dl")!;
    expect(within(horse).queryByText("Your Interest Earned")).toBeNull();
  });

  it("卡片态默认展开，点 chevron 按行角色折叠到 primary 字段", async () => {
    viewport.mobile = true;
    const user = userEvent.setup();
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);

    const hype = screen.getAllByTestId("lending-asset")[1]!.closest("dl")!;
    await user.click(within(hype).getByRole("button", { name: "Collapse" }));

    expect(
      within(hype)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["Liq. Price", "Your Supplied"]);
  });

  it("Collapse All / Expand All 只在卡片态出现，往返正确", async () => {
    const user = userEvent.setup();
    const desktop = render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);
    expect(screen.queryByRole("button", { name: "Collapse All" })).toBeNull();
    desktop.unmount();

    viewport.mobile = true;
    render(<EarnSupplyTable rows={rows} columns={COLUMNS} />);
    await user.click(screen.getByRole("button", { name: "Collapse All" }));
    expect(screen.getAllByRole("button", { name: "Expand" })).toHaveLength(rows.length);

    await user.click(screen.getByRole("button", { name: "Expand All" }));
    expect(screen.getAllByRole("button", { name: "Collapse" })).toHaveLength(rows.length);
  });
});

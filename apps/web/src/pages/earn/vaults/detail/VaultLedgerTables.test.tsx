// @vitest-environment jsdom
/**
 * vault 详情 Deposits and Withdrawals / Depositors 两张只读表：列、单元格格式、着色对齐官方实测
 * （docs/spikes/hl-parent-vault-account-state/raw/dom3_deposits_depositors.json）。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { VaultLedgerUpdateRow } from "@sigla/vaults";
import { formatVaultLedgerUsdc, projectVaultDepositors } from "@sigla/vaults/testing";

import { PROGRESSIVE_ROWS_PAGE } from "@/account";
import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { VaultDepositorsTable, VaultLedgerUpdatesTable } from "./VaultLedgerTables";

const TX = `0x${"f".repeat(64)}`;

function row(
  id: string,
  kind: VaultLedgerUpdateRow["kind"],
  valueChange: string,
): VaultLedgerUpdateRow {
  return {
    id,
    time: 1_790_000_000_000,
    hash: TX,
    kind,
    valueChange: new BigNumber(valueChange),
    valueChangeText: formatVaultLedgerUsdc(new BigNumber(valueChange)),
  };
}

const read = (rows: readonly VaultLedgerUpdateRow[]) => ({
  rows,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
});

afterEach(() => {
  cleanup();
});

describe("VaultLedgerUpdatesTable", () => {
  it("官方列；Time 链 explorer；金额全精度 + 千分位，只给 Account Value Change 着色；无按钮", () => {
    render(
      <VaultLedgerUpdatesTable
        read={read([
          row("a", "vaultDeposit", "10221.569809"),
          row("b", "vaultWithdraw", "-125074.47"),
          row("c", "vaultDistribution", "-981171.0899969999"),
          row("d", "vaultCreate", "290000"),
        ])}
      />,
    );

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Time",
      "Status",
      "Action",
      "Source",
      "Destination",
      "Account Value Change",
      "Fee",
    ]);
    const bodyRows = screen.getAllByRole("row").slice(1);
    const cells = (at: number) => within(bodyRows[at]!).getAllByRole("cell");
    expect(
      cells(0)
        .map((cell) => cell.textContent)
        .slice(1),
    ).toEqual([
      "Completed",
      "Vault Deposit",
      "Trading Account",
      "Trading Account",
      "10,221.569809 USDC",
      "--",
    ]);
    expect(cells(1)[2]?.textContent).toBe("Vault Withdrawal");
    expect(cells(1)[5]?.textContent).toBe("-125,074.47 USDC");
    expect(cells(2)[2]?.textContent).toBe("Vault Distribution");
    expect(cells(2)[5]?.textContent).toBe("-981,171.0899969999 USDC");
    expect(cells(3)[2]?.textContent).toBe("Create Vault");
    expect(cells(3)[6]?.textContent).toBe("--");
    expect(cells(0)[5]?.className).toContain("text-long");
    expect(cells(1)[5]?.className).toContain("text-short");
    expect(cells(1)[2]?.className ?? "").not.toMatch(/text-(long|short)/);
    expect(within(bodyRows[0]!).getByRole("link").getAttribute("href")).toMatch(
      new RegExp(`/tx/${TX}$`),
    );
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("空态与加载态", () => {
    const { rerender } = render(<VaultLedgerUpdatesTable read={read([])} />);
    expect(screen.getByTestId("vault-ledger-empty")).toBeTruthy();

    rerender(<VaultLedgerUpdatesTable read={{ ...read([]), isLoading: true }} />);
    expect(screen.getByTestId("vault-ledger-loading")).toBeTruthy();
  });

  it("超过一批（HLP 可达 2654 行）时首渲只挂一批 + 存在哨兵，不足一批时全挂、无哨兵", () => {
    const manyRows = Array.from({ length: PROGRESSIVE_ROWS_PAGE * 2 + 50 }, (_, index) =>
      row(String(index), "vaultDeposit", "1"),
    );
    const { rerender } = render(<VaultLedgerUpdatesTable read={read(manyRows)} />);

    expect(screen.getAllByRole("row")).toHaveLength(PROGRESSIVE_ROWS_PAGE + 1);
    expect(screen.getByTestId("vault-ledger-more")).toBeTruthy();

    rerender(<VaultLedgerUpdatesTable read={read(manyRows.slice(0, 30))} />);
    expect(screen.getAllByRole("row")).toHaveLength(31);
    expect(screen.queryByTestId("vault-ledger-more")).toBeNull();
  });
});

describe("VaultDepositorsTable", () => {
  it("按 Vault Amount 降序；地址 ASCII 三点缩写、Leader 原样；PnL 负号在 $ 前且不着色", () => {
    const follower = (user: string, vaultEquityUsd: string, pnlUsd: string) => ({
      user,
      vaultEquityUsd,
      pnlUsd,
      allTimePnlUsd: pnlUsd,
      daysFollowing: 169,
      vaultEntryTime: 1,
      lockupUntil: 1,
    });
    render(
      <VaultDepositorsTable
        view={projectVaultDepositors([
          follower("0x815000000000000000000000000000000000ae12", "0", "-0.19"),
          follower("Leader", "594311.78", "294239.46"),
        ])}
      />,
    );

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Depositor",
      "Vault Amount",
      "Unrealized PNL",
      "All-time PNL",
      "Days Following",
    ]);
    const bodyRows = screen.getAllByRole("row").slice(1);
    expect(
      within(bodyRows[0]!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["Leader", "$594,311.78", "$294,239.46", "$294,239.46", "169"]);
    const negative = within(bodyRows[1]!).getAllByRole("cell");
    expect(negative.map((cell) => cell.textContent)).toEqual([
      "0x8150...ae12",
      "$0.00",
      "-$0.19",
      "-$0.19",
      "169",
    ]);
    expect(negative[2]?.className ?? "").not.toMatch(/text-(long|short)/);
    expect(screen.queryAllByRole("link")).toEqual([]);
  });
});

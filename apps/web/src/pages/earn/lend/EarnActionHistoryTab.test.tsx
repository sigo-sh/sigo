import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { lendingRuntimeSlot, type EarnActionOperation } from "@sigla/lending";
import {
  createTestLendingRuntime,
  EarnAction,
  type TestLendingRuntimeOptions,
} from "@sigla/lending/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { type Address } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";
import { render, screen, waitFor, within } from "@/platform/i18n/renderWithI18n.fixture";

import { EarnActionHistoryTab } from "./EarnActionHistoryTab";

const mocks = vi.hoisted(() => ({
  downloadCsv: vi.fn(),
}));

vi.mock("@sigla/uikit/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/lib/csv")>()),
  downloadCsv: mocks.downloadCsv,
}));

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

function action(
  operation: EarnActionOperation,
  time: number,
  amount: string,
  token = "USDC",
  interestAmount = "0.0",
) {
  return new EarnAction({
    time,
    hash: `0xhash${String(time)}`,
    token,
    operation,
    amount,
    interestAmount,
  });
}

/** 真 `useEarnActions` 经假 Lending runtime 读账本（不再替换 hook）。 */
function renderTab(
  earnActions: TestLendingRuntimeOptions["earnActions"],
  accountMode: AccountAbstractionMode | undefined = "unifiedAccount",
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createTestLendingRuntime({ earnActions });
  return render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(lendingRuntimeSlot, runtime)]}>
        <EarnActionHistoryTab address={ADDRESS} accountMode={accountMode} tokens={[]} />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

function bodyRows() {
  return screen.getAllByRole("row").slice(1);
}

function cellTexts(row: HTMLElement) {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

describe("EarnActionHistoryTab", () => {
  beforeEach(() => {
    mocks.downloadCsv.mockReset();
  });

  // 官方三条样例口径（spike 账户 testnet 实测行）：repay 含利息不计入、borrow 正向、HYPE supply。
  it("对拍官方三条样例行：方向、符号、利息不计入、Fee --", async () => {
    renderTab([
      action("supply", 1, "1.0", "HYPE"),
      action("borrow", 2, "10.0"),
      action("repay", 3, "7.00000269", "USDC", "0.00000215"),
    ]);

    await waitFor(() => expect(bodyRows()).toHaveLength(3));
    const [repay, borrow, supply] = bodyRows();
    expect(cellTexts(repay!).slice(1)).toEqual([
      "Completed",
      "Repay",
      "Trading Account",
      "Earn",
      "-7.00000269 USDC",
      "--",
    ]);
    expect(cellTexts(borrow!).slice(1)).toEqual([
      "Completed",
      "Borrow",
      "Earn",
      "Trading Account",
      "10 USDC",
      "--",
    ]);
    expect(cellTexts(supply!).slice(1, 6)).toEqual([
      "Completed",
      "Supply",
      "Trading Account",
      "Earn",
      "-1 HYPE",
    ]);
    expect(within(repay!).getByText("-7.00000269 USDC").className).toContain("text-short");
    expect(within(borrow!).getByText("10 USDC").className).toContain("text-long");
    expect(
      within(repay!).getByRole("link", { name: "View transaction" }).getAttribute("href"),
    ).toBe(platformRuntime.network.getExplorerTxUrl("0xhash3"));
  });

  it("分离余额账户的现货侧叫 Spot", async () => {
    renderTab([action("withdraw", 1, "1")], "disabled");

    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    expect(cellTexts(bodyRows()[0]!).slice(3, 5)).toEqual(["Earn", "Spot"]);
  });

  it("账户模式未知时不渲染行（避免错标位置）", async () => {
    const earnActions = vi.fn(() => [action("withdraw", 1, "1")]);
    renderTab(earnActions, undefined);

    await waitFor(() => expect(earnActions).toHaveBeenCalled());
    expect(screen.getByText("Loading earn actions…")).toBeTruthy();
    expect(screen.queryByText("Withdraw")).toBeNull();
  });

  it("tab 内 25 行分页", async () => {
    const actions = Array.from({ length: 30 }, (_, i) => action("supply", i + 1, "1"));
    renderTab(actions);

    await waitFor(() => expect(bodyRows()).toHaveLength(25));
    await userEvent.click(screen.getByText("2"));
    expect(bodyRows()).toHaveLength(5);
  });

  it("空态 No earn transactions yet，导出置灰", async () => {
    renderTab([]);

    expect(await screen.findByText("No earn transactions yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Export CSV/ }).hasAttribute("disabled")).toBe(true);
  });

  it("Export CSV：文件名 earn_action_history、时间升序", async () => {
    renderTab([action("supply", 1, "1"), action("borrow", 2, "3")]);

    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    const [content, fileName] = mocks.downloadCsv.mock.calls[0]!;
    expect(fileName).toBe("earn_action_history.csv");
    const lines = String(content).split("\n");
    expect(lines[1]).toMatch(/,supply,trading,earn,-1 USDC,0 USDC$/);
    expect(lines[2]).toMatch(/,borrow,earn,trading,3 USDC,0 USDC$/);
  });

  it("读失败给重试", async () => {
    const earnActions = vi.fn(() => Promise.reject(new Error("ledger unavailable")));
    renderTab(earnActions);

    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(earnActions).toHaveBeenCalledTimes(2));
  });
});

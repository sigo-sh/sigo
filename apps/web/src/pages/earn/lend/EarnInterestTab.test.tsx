import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { lendingRuntimeSlot } from "@sigla/lending";
import {
  createTestLendingRuntime,
  EarnInterestRecord,
  type TestLendingRuntimeOptions,
} from "@sigla/lending/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import { render, screen, waitFor, within } from "@/platform/i18n/renderWithI18n.fixture";

import { EarnInterestTab } from "./EarnInterestTab";

const mocks = vi.hoisted(() => ({
  downloadCsv: vi.fn(),
}));

vi.mock("@sigla/uikit/lib/csv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/lib/csv")>()),
  downloadCsv: mocks.downloadCsv,
}));

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;
const TOKENS = [
  { index: 0, name: "USDC", displayName: "USDC", szDecimals: 8, weiDecimals: 8 },
  { index: 1, name: "USDT", displayName: "USDT", szDecimals: 2, weiDecimals: 6 },
];

function record(time: number, token: string, borrow: string, supply: string) {
  return new EarnInterestRecord({ time, token, borrow, supply });
}

/** 真 `useEarnInterest` 经假 Lending runtime 读 Interest（不再替换 hook）。 */
function renderTab(interest: TestLendingRuntimeOptions["interest"]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createTestLendingRuntime({ interest });
  return render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(lendingRuntimeSlot, runtime)]}>
        <EarnInterestTab address={ADDRESS} tokens={TOKENS} />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

function bodyRows() {
  return screen.getAllByRole("row").slice(1);
}

describe("EarnInterestTab", () => {
  beforeEach(() => {
    mocks.downloadCsv.mockReset();
  });

  it("Paid = −borrow 着色、0 显示 --、精度按 token weiDecimals", async () => {
    renderTab([record(2, "USDT", "0.1234567", "0"), record(1, "USDC", "0", "0.00001327")]);

    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    const [usdt, usdc] = bodyRows();
    const usdtCells = within(usdt!).getAllByRole("cell");
    expect(usdtCells[1]?.textContent).toContain("USDT");
    expect(usdtCells[2]?.textContent).toContain("-0.123456");
    expect(within(usdtCells[2]!).getByText("-0.123456").className).toContain("text-short");
    expect(usdtCells[3]?.textContent).toContain("--");
    const usdcCells = within(usdc!).getAllByRole("cell");
    expect(usdcCells[2]?.textContent).toContain("--");
    expect(within(usdcCells[3]!).getByText("0.00001327").className).toContain("text-long");
  });

  it("tab 内 25 行分页", async () => {
    const records = Array.from({ length: 30 }, (_, i) => record(30 - i, "USDC", "0", "0.1"));
    renderTab(records);

    await waitFor(() => expect(bodyRows()).toHaveLength(25));
    await userEvent.click(screen.getByText("2"));
    expect(bodyRows()).toHaveLength(5);
  });

  it("空态 No interest yet，导出置灰", async () => {
    renderTab([]);

    expect(await screen.findByText("No interest yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Export CSV/ }).hasAttribute("disabled")).toBe(true);
  });

  it("Export CSV 导出全量原值、文件名 borrow_lend_interest", async () => {
    renderTab([record(1, "USDC", "0.5", "0")]);

    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    const [content, fileName] = mocks.downloadCsv.mock.calls[0]!;
    expect(fileName).toBe("borrow_lend_interest.csv");
    expect(String(content).split("\n")[1]).toMatch(/,USDC,0\.5,0$/);
  });

  it("读失败给重试", async () => {
    const interest = vi.fn(() => Promise.reject(new Error("interest unavailable")));
    renderTab(interest);

    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(interest).toHaveBeenCalledTimes(2));
  });
});

import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StakingAction } from "@sigla/staking";

import { cleanup, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { mocks, renderPage, setUpStakingTab } from "./StakingTab.fixture";

const initialViewportWidth = window.innerWidth;
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  get matches() {
    const maxWidth = query.match(/\(max-width:\s*(\d+)px\)/)?.[1];
    return maxWidth !== undefined && window.innerWidth <= Number.parseInt(maxWidth, 10);
  },
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}));

beforeEach(setUpStakingTab);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: initialViewportWidth });
});

describe("StakingTab 窄屏排序入口（SIGLA-1326）", () => {
  it("访客工具条与宽屏同为七列，不新增 Your Stake 入口", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 740 });
    mocks.masterAddress.mockReturnValue(undefined);
    await renderPage();
    const toolbar = screen.getByRole("toolbar", { name: "Sort validators" });
    const keys = within(toolbar)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(keys).toHaveLength(7);
    expect(within(toolbar).queryByRole("button", { name: "Your Stake" })).toBeNull();

    cleanup();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 768 });
    await renderPage();
    expect(screen.getAllByRole("columnheader").map((column) => column.textContent)).toEqual(keys);
  });

  it("740px 验证人卡片提供八列排序，首次升序、再次降序", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 740 });
    const user = userEvent.setup();
    await renderPage();

    const toolbar = screen.getByRole("toolbar", { name: "Sort validators" });
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "Name",
      "Description",
      "Stake",
      "Your Stake",
      "Uptime",
      "Est. APR",
      "Status",
      "Commission",
    ]);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByText(/^(Alpha|Bravo)$/).map((node) => node.textContent)).toEqual([
      "Bravo",
      "Alpha",
    ]);
    await user.click(within(toolbar).getByRole("button", { name: "Name" }));
    expect(screen.getAllByText(/^(Alpha|Bravo)$/).map((node) => node.textContent)).toEqual([
      "Alpha",
      "Bravo",
    ]);
    expect(toolbar.querySelectorAll("svg")).toHaveLength(1);
    await user.click(within(toolbar).getByRole("button", { name: "Name" }));
    expect(screen.getAllByText(/^(Alpha|Bravo)$/).map((node) => node.textContent)).toEqual([
      "Bravo",
      "Alpha",
    ]);
  });

  it("740px Rewards 工具条复用金额排序并能翻转", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 740 });
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "0",
          undelegatedHype: "0",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
        delegations: [],
        actions: [],
        rewards: [
          { timeMs: 1_700_000_000_000, source: "delegation", amountHype: "0.1" },
          { timeMs: 1_700_000_001_000, source: "commission", amountHype: "0.5" },
        ],
      },
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("tab", { name: "Staking Reward History" }));

    const toolbar = screen.getByRole("toolbar", { name: "Sort staking rewards" });
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Time", "Source", "Amount"]);
    const amounts = () => screen.getAllByText(/^0\.[15]0000000$/).map((node) => node.textContent);
    await user.click(within(toolbar).getByRole("button", { name: "Amount" }));
    expect(amounts()).toEqual(["0.10000000", "0.50000000"]);
    await user.click(within(toolbar).getByRole("button", { name: "Amount" }));
    expect(amounts()).toEqual(["0.50000000", "0.10000000"]);
  });

  it("768px 不提供窄屏工具条，宽屏列头仍可排序", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 768 });
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByRole("toolbar")).toBeNull();
    await user.click(
      within(screen.getByRole("columnheader", { name: "Name" })).getByRole("button"),
    );
    expect(screen.getAllByRole("row")[1]!.querySelector("td")!.textContent).toBe("Alpha");
  });
  it("740px Action 工具条包含全部排序列并复用金额翻转", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 740 });
    const deposit: StakingAction = {
      id: "first",
      hash: "first",
      timeMs: 1_700_000_000_000,
      kind: "deposit",
      amountHype: "10",
      validator: null,
      withdrawalPhase: null,
      completionMs: null,
      isSettled: false,
    };
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "0",
          undelegatedHype: "0",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
        delegations: [],
        rewards: [],
        actions: [
          deposit,
          {
            ...deposit,
            id: "second",
            hash: "second",
            timeMs: deposit.timeMs + 1000,
            amountHype: "2",
          },
        ],
      },
    });
    const user = userEvent.setup();
    const { container } = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));
    const toolbar = screen.getByRole("toolbar", { name: "Sort staking actions" });
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Time", "Action", "Validator", "Amount Change"]);
    const amounts = () =>
      [...container.querySelectorAll("dl")].map(
        (row) => row.querySelectorAll("dd")[3]!.textContent,
      );
    await user.click(within(toolbar).getByRole("button", { name: "Amount Change" }));
    expect(amounts()).toEqual(["2", "10"]);
    await user.click(within(toolbar).getByRole("button", { name: "Amount Change" }));
    expect(amounts()).toEqual(["10", "2"]);
  });
});

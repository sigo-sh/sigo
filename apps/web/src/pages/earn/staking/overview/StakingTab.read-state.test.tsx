import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cleanup, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { mocks, renderPage, setUpStakingTab, validator } from "./StakingTab.fixture";

beforeEach(setUpStakingTab);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function summaryValue(label: string) {
  return screen.getAllByText(label)[0]!.parentElement!.lastElementChild!.textContent;
}

function unknownOverview(isError = false) {
  mocks.overview.mockReturnValue({ data: undefined, isPending: !isError, isError });
}

describe("StakingTab 查询可用性（SIGLA-1327）", () => {
  it("验证人初读加载保留表头并给未知全网质押占位", async () => {
    mocks.validators.mockReturnValue({ data: undefined, isPending: true, isError: false });
    await renderPage();
    expect(screen.getByRole("status").textContent).toBe("Loading validators…");
    expect(screen.queryByText("No validators found")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
    expect(summaryValue("Total Staked")).toBe("-");
  });

  it("验证人无缓存失败可重试，随后成功呈现行", async () => {
    mocks.validators.mockReturnValue({ data: undefined, isError: true, isPending: false });
    const user = userEvent.setup();
    await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("Validators are unavailable.");
    expect(screen.queryByText("No validators found")).toBeNull();
    expect(summaryValue("Total Staked")).toBe("-");
    // Retry = 真重取：下一次取数成功即呈现行。
    mocks.validators.mockReturnValue({ data: [validator()], isError: false, isPending: false });
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Alpha")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("已取得验证人数据即使后台失败仍显示行与真实汇总", async () => {
    mocks.validators.mockReturnValue({ data: [validator()], isError: true, isPending: false });
    await renderPage();
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(summaryValue("Total Staked")).toBe("1,234");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("成功的空验证人列表仍显示原空态和真实零", async () => {
    mocks.validators.mockReturnValue({ data: [], isError: true, isPending: false });
    await renderPage();
    expect(screen.getByText("No validators found")).toBeTruthy();
    expect(summaryValue("Total Staked")).toBe("0");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  for (const [tab, empty] of [
    ["Staking Reward History", "No staking rewards yet"],
    ["Staking Action History", "No staking actions yet"],
  ] as const) {
    it(`${tab} 首读显示加载而非空态，账户未知不伪装零`, async () => {
      unknownOverview();
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.getByRole("status").textContent).toBe("Loading staking history…");
      expect(screen.queryByText(empty)).toBeNull();
      expect(summaryValue("Your Stake")).toBe("-");
      expect(screen.queryByText("0.00000000 HYPE")).toBeNull();
      expect(screen.getByRole("columnheader", { name: "Time" })).toBeTruthy();
    });

    it(`${tab} 无数据失败显示 Retry 和未知余额`, async () => {
      unknownOverview(true);
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole("tab", { name: tab }));
      const error = screen
        .getAllByRole("alert")
        .find((node) => node.textContent?.includes("Staking history"))!;
      expect(error.textContent).toContain("Staking history is unavailable.");
      expect(screen.queryByText(empty)).toBeNull();
      expect(screen.getByText("Staking account data is unavailable.")).toBeTruthy();
      expect(summaryValue("Your Stake")).toBe("-");
      const before = mocks.overview.mock.calls.length;
      await user.click(within(error).getByRole("button", { name: "Retry" }));
      await vi.waitFor(() => expect(mocks.overview.mock.calls.length).toBe(before + 1));
    });

    it(`${tab} 访客查询停用仍显示空态`, async () => {
      mocks.masterAddress.mockReturnValue(undefined);
      unknownOverview(true);
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.getByText(empty)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it(`${tab} 已取得的空数据后台失败仍是空态`, async () => {
      const data = mocks.overview().data;
      mocks.overview.mockReturnValue({
        data: { ...data, rewards: [], actions: [] },
        isError: true,
      });
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.getByText(empty)).toBeTruthy();
      expect(summaryValue("Your Stake")).toBe("12");
      expect(screen.queryByRole("alert")).toBeNull();
    });
  }

  it("overview 后台失败保留已取得的奖励和 Action 行", async () => {
    const data = mocks.overview().data;
    mocks.overview.mockReturnValue({
      data: {
        ...data,
        actions: [
          {
            id: "cached",
            hash: "cached",
            timeMs: 1_700_000_000_000,
            kind: "deposit",
            amountHype: "2",
            validator: null,
            withdrawalPhase: null,
            completionMs: null,
            isSettled: false,
          },
        ],
      },
      isError: true,
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("tab", { name: "Staking Reward History" }));
    expect(screen.getByText("0.50000000")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));
    expect(screen.getByText("Spot to Staking Transfer")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(summaryValue("Your Stake")).toBe("12");
  });

  it("overview 已到但 spot HYPE 未到时只给可转入余额占位", async () => {
    // spot 余额 HTTP 永不回来 ⇒ spot 侧 HYPE 未到。
    mocks.spotClearinghouseState.mockReturnValue(new Promise(() => undefined));
    await renderPage();
    expect(screen.getByText("3.50000000 HYPE")).toBeTruthy();
    expect(screen.queryByText("0.00000000 HYPE")).toBeNull();
    expect(summaryValue("Your Stake")).toBe("12");
  });
});

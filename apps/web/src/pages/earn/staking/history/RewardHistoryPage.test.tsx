import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_MASTER_ADDRESS } from "@sigla/account/testing";
import { bindStakingPreferenceStorage } from "@sigla/staking";
import type { TestStakingOverview } from "@sigla/staking/testing";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { createStakingTestEnv, deferred } from "../stakingRuntime.fixture";
import { RewardHistoryPage } from "./RewardHistoryPage";
import { actions, rewards } from "./StakingHistoryPage.fixture";

const DATA: TestStakingOverview = { rewards, actions };

/** 用户概览读口：每次取数调用一次（摆 pending / 失败 / 恢复按调用次序）。 */
const overview = vi.fn<() => TestStakingOverview | Promise<TestStakingOverview>>();

function renderPage(account: typeof TEST_MASTER_ADDRESS | null = TEST_MASTER_ADDRESS) {
  const env = createStakingTestEnv({ account, staking: { overview } });
  return { ...render(env.wrap(<RewardHistoryPage />)), env };
}

beforeEach(() => {
  // 排序偏好是模块级单例（SIGLA-1323），未注入 storage 时退化为会话内存态——不重置会让
  // 一个用例点过的列头排序漏进下一个用例。
  bindStakingPreferenceStorage(undefined);
  overview.mockReset();
  overview.mockReturnValue(DATA);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Reward History 全页（SIGLA-1330）", () => {
  it("独立标题、原三列、Time降序25行和5/10/25/50分页", async () => {
    renderPage();
    await screen.findByText("0.02900000");
    expect(screen.getByRole("heading", { name: "Staking Reward History" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((node) => node.textContent)).toEqual([
      "Time",
      "Source",
      "Amount",
    ]);
    expect(screen.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    expect(screen.getAllByRole("row")).toHaveLength(26);
    expect(within(screen.getAllByRole("row")[1]!).getByText("0.02900000")).toBeTruthy();
    const size = screen.getByRole("combobox", { name: "Rows per page" });
    expect((size as HTMLSelectElement).value).toBe("25");
    expect(
      within(size)
        .getAllByRole("option")
        .map((node) => node.textContent),
    ).toEqual(["5", "10", "25", "50"]);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Statistics window" })).toBeNull();
    expect(screen.queryByText("Export CSV")).toBeNull();
    expect(screen.queryByText("Staking Balance")).toBeNull();
  });

  it("改尺寸回首页，页末夹界；排序升降可切且重挂回独立默认", async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await screen.findByText("0.02900000");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText(/26-30 of 30/)).toBeTruthy();
    const size = screen.getByRole("combobox", { name: "Rows per page" });
    for (const value of ["50", "5", "10"]) {
      await user.selectOptions(size, value);
      expect(screen.getByText(new RegExp(`1-${value === "50" ? "30" : value} of 30`))).toBeTruthy();
    }
    await user.click(
      within(screen.getByRole("columnheader", { name: "Time" })).getByRole("button"),
    );
    expect(screen.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    expect(within(screen.getAllByRole("row")[1]!).getByText("0.00000000")).toBeTruthy();
    await user.click(
      within(screen.getByRole("columnheader", { name: "Time" })).getByRole("button"),
    );
    expect(within(screen.getAllByRole("row")[1]!).getByText("0.02900000")).toBeTruthy();
    view.unmount();
    renderPage();
    await screen.findByText("0.02900000");
    expect(
      (screen.getByRole("combobox", { name: "Rows per page" }) as HTMLSelectElement).value,
    ).toBe("25");
    expect(screen.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("行点击只读，不弹窗、不导航", async () => {
    const before = window.location.href;
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("0.02900000"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.href).toBe(before);
  });

  it("首次加载保留表头，失败给Retry并在恢复后展示数据", async () => {
    const first = deferred<TestStakingOverview>();
    overview.mockReturnValueOnce(first.promise);
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole("status").textContent).toBe("Loading staking history…");
    expect(screen.queryByText("No staking rewards yet")).toBeNull();
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
    await act(async () => first.reject(new Error("offline")));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Staking history is unavailable.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("0.02900000")).toBeTruthy();
    expect(overview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("有缓存后台失败继续展示，缓存真空仍用原空态", async () => {
    const view = renderPage();
    await screen.findByText("0.02900000");
    overview.mockRejectedValue(new Error("offline"));
    await act(() => view.env.queryClient.refetchQueries());
    expect(screen.getByText("0.02900000")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    view.unmount();

    overview.mockReturnValueOnce({ ...DATA, rewards: [] });
    const empty = renderPage();
    await screen.findByText("No staking rewards yet");
    await act(() => empty.env.queryClient.refetchQueries());
    expect(screen.getByText("No staking rewards yet")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("访客停用查询用原空态，空表不出现余额或写动作", () => {
    renderPage(null);
    expect(screen.getByText("No staking rewards yet")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByTestId("staking-open-stake")).toBeNull();
    expect(overview).not.toHaveBeenCalled();
  });
});

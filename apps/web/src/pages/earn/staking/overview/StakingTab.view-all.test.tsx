import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StakingAction } from "@sigla/staking";

import { useLocaleStore } from "@/platform/i18n/localeStore";
import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { mocks, renderPage, setUpStakingTab, validator } from "./StakingTab.fixture";

beforeEach(() => {
  setUpStakingTab();
  mocks.validators.mockReturnValue({
    data: Array.from({ length: 250 }, (_, i) =>
      validator({
        address: `0x${i.toString(16).padStart(40, "0")}`,
        name: `Validator ${String(i).padStart(3, "0")}`,
      }),
    ),
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useLocaleStore.getState().setLang("en-US");
});

describe("Staking 内嵌 View All（SIGLA-1324）", () => {
  it("固定25行并通过真链接进入当前locale全页", async () => {
    useLocaleStore.getState().setLang("zh-CN");
    const user = userEvent.setup();
    await renderPage();
    expect(screen.getByRole("link", { name: "View All" }).getAttribute("href")).toBe(
      "/zh-CN/staking/validatorPerformance",
    );
    expect(screen.queryByRole("combobox", { name: "Rows per page" })).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(26);
    expect(screen.getByText(/1-25 of 250/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText(/26-50 of 250/)).toBeTruthy();
  });

  it.each(["en-US", "zh-CN"])("%s 的历史入口是真链接，内嵌仍固定25行", async (locale) => {
    useLocaleStore.getState().setLang(locale);
    const data = mocks.overview().data;
    const actions: StakingAction[] = Array.from({ length: 28 }, (_, i) => ({
      id: String(i),
      hash: String(i),
      timeMs: 1_700_000_000_000 + i * 1000,
      kind: "deposit",
      amountHype: "1",
      validator: null,
      withdrawalPhase: null,
      completionMs: null,
      isSettled: false,
    }));
    mocks.overview.mockReturnValue({
      data: {
        ...data,
        actions,
        rewards: Array.from({ length: 28 }, (_, i) => ({
          timeMs: 1_700_000_000_000 + i * 1000,
          source: "delegation",
          amountHype: "0.1",
        })),
      },
    });
    const user = userEvent.setup();
    await renderPage();
    for (const [tab, path] of [
      ["Staking Reward History", "rewardHistory"],
      ["Staking Action History", "actionHistory"],
    ] as const) {
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.queryByRole("combobox", { name: "Rows per page" })).toBeNull();
      expect(screen.getByRole("link", { name: "View All" }).getAttribute("href")).toBe(
        `/${locale}/staking/${path}`,
      );
      expect(screen.getAllByRole("row")).toHaveLength(26);
      expect(screen.getByText(/1-25 of 28/)).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Next page" }));
      expect(screen.getByText(/26-28 of 28/)).toBeTruthy();
    }
  });
});

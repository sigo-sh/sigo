import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_MASTER_ADDRESS } from "@sigla/account/testing";
import type { Validator } from "@sigla/staking";

import { cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { createStakingTestEnv } from "../stakingRuntime.fixture";
import { ValidatorPerformancePage } from "./ValidatorPerformancePage";

const VALIDATORS: Validator[] = Array.from({ length: 250 }, (_, i) => {
  const address = `0x${i.toString(16).padStart(40, "0")}` as Validator["address"];
  return {
    description: "Validator performance fixture",
    commissionPct: "1",
    stakeHype: "1234.9",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 1,
    stats: {
      day: { uptimeFraction: "1", predictedApr: "0.05", nSamples: 1000 },
      week: { uptimeFraction: "0.99", predictedApr: "0.0371", nSamples: 7000 },
      month: { uptimeFraction: "0.98", predictedApr: "0.03", nSamples: 30000 },
    },
    address,
    signer: address,
    name: `Validator ${String(i).padStart(3, "0")}`,
  };
});

/** 渲染并等验证人列表落定（首读是异步的）。 */
async function renderPage(account: typeof TEST_MASTER_ADDRESS | null = TEST_MASTER_ADDRESS) {
  const env = createStakingTestEnv({
    account,
    staking: { validators: VALIDATORS, overview: { delegations: [] } },
  });
  const view = render(env.wrap(<ValidatorPerformancePage />));
  await screen.findByText("Validator 000");
  return view;
}

afterEach(() => {
  cleanup();
});

describe("Validator Performance 全页（SIGLA-1324）", () => {
  it("独立页面默认7D、八列、25行，只有窗口和分页选择器", async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(screen.getByRole("heading", { name: "Validator Performance" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((node) => node.textContent)).toEqual([
      "Name",
      "Description",
      "Stake",
      "Your Stake",
      "Uptime",
      "Est. APR",
      "Status",
      "Commission",
    ]);
    expect(screen.getAllByRole("row")).toHaveLength(26);
    const windowSelect = screen.getByRole("combobox", { name: "Statistics window" });
    expect((windowSelect as HTMLSelectElement).value).toBe("week");
    expect(
      within(windowSelect)
        .getAllByRole("option")
        .map((node) => node.textContent),
    ).toEqual(["24h", "7D", "30D"]);
    await user.selectOptions(windowSelect, "day");
    expect((windowSelect as HTMLSelectElement).value).toBe("day");
    await user.selectOptions(windowSelect, "month");
    expect((windowSelect as HTMLSelectElement).value).toBe("month");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText("Staking Balance")).toBeNull();
    expect(screen.queryByTestId("staking-open-stake")).toBeNull();
  });

  it("全页5/10/25/50，改大小回第一页，50行末页201-250", async () => {
    const user = userEvent.setup();
    await renderPage();
    const size = screen.getByRole("combobox", { name: "Rows per page" });
    expect(
      within(size)
        .getAllByRole("option")
        .map((node) => node.textContent),
    ).toEqual(["5", "10", "25", "50"]);
    expect((size as HTMLSelectElement).value).toBe("25");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.selectOptions(size, "50");
    expect(screen.getByText(/1-50 of 250/)).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(51);
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText(/201-250 of 250/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("访客也保留八列，Your Stake 逐行显示缺值", async () => {
    await renderPage(null);
    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
    for (const row of screen.getAllByRole("row").slice(1))
      expect(row.querySelectorAll("td")[3]!.textContent).toBe("-");
  });

  it("复用排序升降序但行点击只读，不开sheet或导航", async () => {
    const user = userEvent.setup();
    const before = window.location.href;
    await renderPage();
    const sort = within(screen.getByRole("columnheader", { name: "Name" })).getByRole("button");
    await user.click(sort);
    expect(screen.getAllByRole("row")[1]!.querySelector("td")!.textContent).toBe("Validator 000");
    await user.click(sort);
    expect(screen.getAllByRole("row")[1]!.querySelector("td")!.textContent).toBe("Validator 249");
    await user.click(screen.getByText("Validator 249"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.href).toBe(before);
  });
});

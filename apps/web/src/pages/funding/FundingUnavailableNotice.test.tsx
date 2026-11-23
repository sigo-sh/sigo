// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { FundingUnavailableNotice } from "./FundingUnavailableNotice";

const OPTIONS = [
  { value: "USDC", label: "USDC" },
  { value: "BTC", label: "BTC" },
];

describe("FundingUnavailableNotice", () => {
  it("不可用态保留 Asset 行——否则切到没有可执行 route 的资产后就再也切不回来", () => {
    render(
      <FundingUnavailableNotice
        asset={"BTC"}
        assetOptions={OPTIONS}
        onAssetChange={vi.fn()}
        message="Deposits are temporarily unavailable, please try again later."
        testId="deposit-unavailable"
      />,
    );

    const asset = screen.getByRole("combobox", { name: "Asset" }) as HTMLButtonElement;
    expect(asset.textContent).toContain("BTC");
    expect(asset.disabled).toBe(false);
    expect(
      screen.getByText("Deposits are temporarily unavailable, please try again later."),
    ).toBeTruthy();
  });

  it("连资产都发布不出来时只剩说明——没有可切的东西就不摆一个空下拉", () => {
    render(
      <FundingUnavailableNotice
        asset={""}
        assetOptions={[]}
        onAssetChange={vi.fn()}
        message="Withdrawals are temporarily unavailable, please try again later."
        testId="withdraw-unavailable"
      />,
    );

    expect(screen.queryByRole("combobox", { name: "Asset" })).toBeNull();
    expect(screen.getByTestId("withdraw-unavailable")).toBeTruthy();
  });
});

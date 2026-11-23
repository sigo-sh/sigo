import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { HIP3_DISCLAIMER_STORAGE_KEY } from "@sigla/perps/shell";
import { activePerpMarketStore, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { act, cleanup, render as renderI18n, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { Hip3DeployerDisclaimer } from "./Hip3DeployerDisclaimer";
import { resetHip3DisclaimerSessionForTest } from "./hip3DisclaimerAcknowledgement";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
}));

vi.mock("@/platform/routing/useNavigate", () => ({
  useNavigate: () => mocks.navigate,
}));

const TITLE = "HIP-3 Deployer Disclaimer";

// 活跃市场走真 useActiveMarket：活跃 coin 摆进进程级 store，市场元数据（主 DEX + 两个 HIP-3 dex）摆在 fake perps runtime。
const MARKETS = [
  { coin: "ETH" },
  { coin: "xyz:TSLA", perpDex: "xyz" },
  { coin: "ez:ETH", perpDex: "ez" },
];

function selectCoin(coin: string | null): void {
  activePerpMarketStore.setState({ coin, intent: "push" });
}

function render(markets: typeof MARKETS = MARKETS) {
  return renderI18n(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ markets }))]}
      >
        <Hip3DeployerDisclaimer />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

/** 等 fake runtime 的市场元数据读回并落定（若干宏任务）。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

function disclaimer() {
  return screen.queryByRole("dialog", { name: TITLE });
}

describe("Hip3DeployerDisclaimer", () => {
  beforeEach(() => {
    localStorage.clear();
    resetHip3DisclaimerSessionForTest();
    selectCoin("xyz:TSLA");
    mocks.navigate.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    selectCoin(null);
  });

  it("HIP-3 市场未确认时弹出；勾选前 Confirm 不可用，确认后全局记住（换 dex 也不再弹）", async () => {
    const user = userEvent.setup();
    const first = render();
    await settle();
    expect(disclaimer()).not.toBeNull();
    expect(screen.getByRole("link", { name: "documentation" })).toHaveProperty(
      "href",
      "https://docs.trade.xyz/consolidated-resources/specification-index",
    );

    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox"));
    await user.click(confirm);
    expect(disclaimer()).toBeNull();
    expect(localStorage.getItem(HIP3_DISCLAIMER_STORAGE_KEY)).toBe("true");
    first.unmount();

    resetHip3DisclaimerSessionForTest();
    selectCoin("ez:ETH");
    render();
    await settle();
    expect(disclaimer()).toBeNull();
  });

  it("清掉 storage 后再弹", async () => {
    render();
    await settle();
    expect(disclaimer()).not.toBeNull();
  });

  it("主 DEX / 市场未解析不弹", async () => {
    selectCoin("ETH");
    const main = render();
    await settle();
    expect(disclaimer()).toBeNull();
    main.unmount();

    // 空 universe：真 useActiveMarket 回 undefined。
    selectCoin("xyz:TSLA");
    render([]);
    await settle();
    expect(disclaimer()).toBeNull();
  });

  it("Esc 不关闭；返回主市场且不写确认", async () => {
    const user = userEvent.setup();
    render();
    await settle();
    expect(disclaimer()).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(disclaimer()).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(mocks.navigate).toHaveBeenCalledWith("/trade/ETH");
    expect(localStorage.getItem(HIP3_DISCLAIMER_STORAGE_KEY)).toBeNull();
  });
});

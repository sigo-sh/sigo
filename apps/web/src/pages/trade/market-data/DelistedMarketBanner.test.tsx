// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  type TestPerpMarketSeed,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { act, cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { DelistedMarketBanner } from "./DelistedMarketBanner";

// 活跃市场走真 useActiveMarket：活跃 coin 摆进进程级 store，市场元数据摆在 fake perps runtime。
const MARKETS: ReadonlyArray<TestPerpMarketSeed> = [
  { coin: "ETH", szDecimals: 1 },
  { coin: "MATIC", szDecimals: 1, isDelisted: true },
];

function paint(markets: ReadonlyArray<TestPerpMarketSeed> = MARKETS) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ markets }))]}
      >
        <DelistedMarketBanner />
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

afterEach(() => {
  cleanup();
  activePerpMarketStore.setState({ coin: null, intent: "push" });
});

describe("DelistedMarketBanner（SIGLA-863）", () => {
  it("下架市场显示官方文案横幅", async () => {
    activePerpMarketStore.setState({ coin: "MATIC", intent: "push" });
    paint();

    expect((await screen.findByTestId("delisted-market-banner")).textContent).toBe(
      "This asset has been delisted.",
    );
  });

  it("正常市场不显示", async () => {
    activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
    paint();

    // 等市场元数据落定（ETH 解析完成）后再断言无横幅。
    await settle();
    expect(screen.queryByTestId("delisted-market-banner")).toBeNull();
  });

  it("market 未解析（过渡态）不显示", async () => {
    activePerpMarketStore.setState({ coin: "MATIC", intent: "push" });
    // 空 universe：真 useActiveMarket 回 undefined。
    paint([]);
    await settle();

    expect(screen.queryByTestId("delisted-market-banner")).toBeNull();
  });
});

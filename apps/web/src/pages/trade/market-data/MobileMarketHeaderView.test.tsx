// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { MobileMarketHeaderView } from "./MobileMarketHeaderView";

describe("MobileMarketHeaderView", () => {
  it("market 未解析的过渡态仍渲染可空 compact chrome", () => {
    // fake runtime 不摆 markets = 空 universe：真 useActiveMarket 回 undefined（过渡态）。
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
        >
          <MobileMarketHeaderView switcher={<span>market</span>} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("mobile-market-header")).toBeTruthy();
    expect(screen.getByTestId("market-last-price").textContent).toBe("—");
  });
});

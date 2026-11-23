// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, outcomeActiveStore } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  DEFAULT_SPOT_COIN,
} from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render as renderI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import type { SelectorTarget } from "./selectorRows";
import { SymbolSelectorTrigger } from "./SymbolSelectorTrigger";

/** spot token 元数据摆设：HIP-3 dex 的抵押币符号经 `useSpotTokenSymbolByIndex` 按 token index 查。 */
function spotToken(name: string, index: number): SpotTokenMetadata {
  return {
    name,
    displayName: name,
    index,
    tokenId: `0x${index.toString(16)}`,
    szDecimals: 2,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  };
}

function render(
  ui: ReactElement,
  perps: TestPerpsRuntimeOptions = {},
  spotTokens: ReadonlyArray<SpotTokenMetadata> = [],
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // perps 走真 hook：活跃市场 / 身份（抵押币解析）由 fake runtime 的 universe + 真 active store 投影。
  // spot 走真 hook：不摆市场 ⇒ 活跃 spot 身份只有定位串（displayName / logo 为 null）；token 表只给 HIP-3 抵押币符号。
  return renderI18n(
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime(perps)),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: spotTokens })),
          // outcome 走真 hook：无活跃 slug ⇒ outcome 身份为 null。
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
        ]}
      >
        {ui}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  spotWrites: [] as string[],
}));

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("@sigla/uikit/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("./useSymbolKeyboardNav", () => ({ useSymbolSelectorHotkey: vi.fn() }));
vi.mock("./SymbolSelectorContent", () => ({
  SymbolSelectorContent: ({
    onSelectTarget,
  }: {
    onSelectTarget: (target: SelectorTarget) => void;
  }) => (
    <button type="button" onClick={() => onSelectTarget({ kind: "spot", key: "HYPE/USDC" })}>
      HYPE/USDC
    </button>
  ),
}));

describe("SymbolSelectorTrigger", () => {
  let unsubscribeSpot: () => void = () => undefined;
  afterEach(() => {
    unsubscribeSpot();
    cleanup();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    // 真 spot active store：默认定位串 HYPE/USDC，记录写入以断言「休眠 store 不被写」。
    activeSpotMarketStore.setState({ coin: DEFAULT_SPOT_COIN, intent: "push" });
    mocks.spotWrites = [];
    outcomeActiveStore.setState({ slug: null, intent: "push" });
    unsubscribeSpot = activeSpotMarketStore.subscribe((state) => {
      mocks.spotWrites.push(state.coin);
    });
    // 真 perp active store：用例按需种活跃 coin；默认未种子（活跃 perp 身份为 null）。
    activePerpMarketStore.setState({ coin: null, intent: "push" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          schemaVersion: 1,
          generatedAt: "2026-10-11T00:00:00.000Z",
          assets: {},
          identities: {},
        }),
      ),
    );
  });

  it.each([
    ["xyz:TSLA", "xyz", "USDC", "TSLA-USDC", 10],
    ["ez:ETH", "ez", "EZSUSD", "ETH-EZSUSD", 20],
    ["ez:ETH", "ez", undefined, "ETH", 20],
  ] as const)(
    "HIP-3 %s 头部使用真实抵押币、独立 dex 徽标与原杠杆",
    async (coin, perpDex, quoteSymbol, name, maxLeverage) => {
      activePerpMarketStore.setState({ coin, intent: "push" });
      // 抵押币 token index 360：符号表里有它 ⇒ 头部计价用该符号；没有 ⇒ 退回不带计价的 coin 名。
      render(
        <SymbolSelectorTrigger kind="perp" />,
        {
          markets: [{ coin, perpDex, szDecimals: 3, maxLeverage, onlyIsolated: true }],
          collateralTokens: { [perpDex]: 360 },
        },
        quoteSymbol === undefined ? [] : [spotToken(quoteSymbol, 360)],
      );
      // 市场元数据 / spot token 表都异步到：先等 market 解析（杠杆只来自 market），再等计价符号收敛。
      await waitFor(() =>
        expect(screen.getByTestId("market-max-leverage").textContent).toBe(`${maxLeverage}x`),
      );
      await waitFor(() => expect(screen.getByTestId("market-display-name").textContent).toBe(name));
      expect(screen.getByTestId("market-dex-badge").textContent).toBe(perpDex);
    },
  );

  it("主 DEX 头部原文与杠杆不变，不出现 deployer 徽标", async () => {
    activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
    render(<SymbolSelectorTrigger kind="perp" />, {
      markets: [{ coin: "ETH", szDecimals: 4, maxLeverage: 25 }],
    });
    await waitFor(() => expect(screen.getByTestId("market-max-leverage").textContent).toBe("25x"));
    expect(screen.getByTestId("market-display-name").textContent).toBe("ETH-USDC");
    expect(screen.queryByTestId("market-dex-badge")).toBeNull();
  });

  it("Perp 页点 Spot 默认对 HYPE/USDC 直接导航，不被休眠 spot store 的等值 no-op 吞掉", () => {
    render(<SymbolSelectorTrigger kind="perp" />);

    fireEvent.click(screen.getByRole("button", { name: "HYPE/USDC" }));

    expect(mocks.navigate).toHaveBeenCalledWith("/trade/HYPE/USDC");
    expect(mocks.spotWrites).toEqual([]);
  });
});

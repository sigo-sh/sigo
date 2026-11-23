// usePerpCollateralSymbol —— 持仓所属 dex 抵押币显示符号（SIGLA-1312）。
// 三态：主 DEX（token index 0 → USDC）/ HIP-3（非 USDC 抵押币）/ multiverse 未就绪（undefined，不臆造）。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  PerpMarket,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { usePerpCollateralSymbol } from "./usePerpCollateralSymbol";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = {
  // 抵押币 token index 走真 `usePerpCollateralTokenIndex`：fake perps runtime 按本摆设出 multiverse。
  perps: {} as TestPerpsRuntimeOptions,
  // 抵押币符号经真 spot token 目录反查：fake runtime 按本表（index → 显示名）摆 tokens。
  spotTokens: new Map<number, string>(),
};

function market(coin: string, perpDex: string | null): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: perpDex === null ? 1 : 110_001,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
    perpDex,
  });
}

function spotTokens(tokens: ReadonlyMap<number, string>): SpotTokenMetadata[] {
  return [...tokens].map(([index, displayName]) => ({
    name: displayName,
    displayName,
    index,
    tokenId: `0x${index.toString(16).padStart(32, "0")}`,
    szDecimals: 2,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  }));
}

// 探针把 hook 结果放进元素 props，再从树上读回来——不在渲染期回写外部变量
// （react-hooks/globals 明令禁止的渲染副作用）。
function Probe({ coin, perpDex }: { coin: string; perpDex: string | null }) {
  return createElement("Probe", {
    result: usePerpCollateralSymbol(market(coin, perpDex), ACTIVE_MARKET_DATA_DEMAND),
  });
}

async function render(coin: string, perpDex: string | null) {
  const root = createRoot();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          RuntimeRegistryProvider,
          {
            create: () => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime(mocks.perps)),
              bindRuntime(
                spotRuntimeSlot,
                createTestSpotRuntime({ tokens: spotTokens(mocks.spotTokens) }),
              ),
            ],
          },
          createElement(Probe, { coin, perpDex }),
        ),
      ),
    );
  });
  // perps multiverse / spot 元数据（React Query + fake info）落定后再读。
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  const probe = root.container.queryAll((element) => element.type === "Probe")[0];
  return probe?.props["result"] as string | undefined;
}

beforeEach(() => {
  mocks.perps = {};
  mocks.spotTokens = new Map();
});

describe("usePerpCollateralSymbol", () => {
  it("主 DEX（token index 0）解析成 USDC", async () => {
    mocks.perps = { markets: [{ coin: "BTC" }] };
    mocks.spotTokens = new Map([[0, "USDC"]]);
    expect(await render("BTC", null)).toBe("USDC");
  });

  it("HIP-3 dex 抵押币非 USDC 时解析成该 dex 的抵押币符号", async () => {
    mocks.perps = {
      markets: [{ coin: "xyz:NVDA", perpDex: "xyz" }],
      collateralTokens: { xyz: 1452 },
    };
    mocks.spotTokens = new Map([[1452, "USDH"]]);
    expect(await render("xyz:NVDA", "xyz")).toBe("USDH");
  });

  it("multiverse 未就绪 / 查不到 index → undefined，不臆造 USDC", async () => {
    // multiverse 里没有 `other-dex` ⇒ 查不到 index。
    mocks.perps = { markets: [{ coin: "BTC" }] };
    mocks.spotTokens = new Map();
    expect(await render("xyz:OTHER", "other-dex")).toBeUndefined();
  });
});

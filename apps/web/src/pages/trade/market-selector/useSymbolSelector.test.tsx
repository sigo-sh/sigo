// @vitest-environment jsdom
// 壳只做组合 + display 投影（ADR-0179）：perps / spot / outcome 都走真 hook + fake runtime（ADR-0323 §5；
// perp 市场 / ctx 由 fake perps runtime 摆，outcome 名单由 fake `/info` 喂 wire），市值覆盖表经 stub `fetch` 供给（它打自家 BFF，不走 HL runtime）。
// wire 字段级增量与失焦冻结归各 context 的 `*SelectorEntry.test.ts` / `use*SelectorEntries.test.tsx`；
// 这里守 display 层：entry 同一引用 ⇒ 行同一引用，市值覆盖只牵连命中行，关键词不重组条目。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ApiConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime, FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";

import type { SelectorRow } from "./selectorRows";
import { useSymbolSelector, type UseSymbolSelectorResult } from "./useSymbolSelector";

const mocks = vi.hoisted(() => ({
  outcomeMetaCalls: 0,
  spotTokens: [] as SpotTokenMetadata[],
  /** 主 DEX 抵押币 token index（缺省 0 = USDC）。 */
  perpCollateralToken: 0,
  /** BFF `/api/market/v1/spot-market-caps` 的线格式回包（值恒字符串）。 */
  marketCaps: {} as Record<string, string>,
  selectorRowEntry: vi.fn(),
}));

vi.mock("./selectorRows", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./selectorRows")>();
  mocks.selectorRowEntry.mockImplementation(actual.selectorRowEntry);
  return { ...actual, selectorRowEntry: mocks.selectorRowEntry };
});
/** perp 市场摆设（主 DEX，szDecimals 5 ⇒ 价格 1 位小数）。 */
const perpMarket = (coin: string) =>
  new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    isDelisted: false,
  });
const PERP_MARKETS = [perpMarket("BTC"), perpMarket("ETH")];

/** perp ctx wire（`allDexsAssetCtxs` 帧内的单市场 ctx）。 */
function perpCtx(markPx = "100", volume = "9000") {
  return {
    markPx,
    prevDayPx: "100",
    funding: "0.0001",
    openInterest: "10",
    dayNtlVlm: volume,
    oraclePx: markPx,
    midPx: null,
    premium: null,
  };
}

const HYPE = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  quoteTokenIdx: 0,
  wsCoin: "@107",
  tokenIdx: 1,
  assetIndex: 107,
  szDecimals: 2,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: true,
});

const HYPE_CTX = {
  coin: "@107",
  markPx: "40",
  prevDayPx: "20",
  dayNtlVlm: "700",
  circulatingSupply: "1000",
  midPx: null,
};

/** standalone outcome 42「Binary」（Yes / No 两侧）的 wire meta；选择器条目由真 hook 投影。 */
const OUTCOME_META = {
  outcomes: [
    { outcome: 42, name: "Binary", description: "", sideSpecs: [{ name: "Yes" }, { name: "No" }] },
  ],
  questions: [],
};

let queryClient = new QueryClient();

/** 挂载并等 spot 行就位（元数据走 React Query、ctx 走 WS 首帧，均异步）。 */
async function mount(outcomeAllowed = false) {
  const perpsRuntime = createTestPerpsRuntime({
    network: "mainnet",
    markets: PERP_MARKETS,
    collateralTokens: { "": mocks.perpCollateralToken },
    assetCtxs: { BTC: perpCtx("100", "9000"), ETH: perpCtx("100", "8000") },
  });
  const runtime = createTestSpotRuntime({
    markets: [HYPE],
    tokens: mocks.spotTokens,
    assetCtxs: [HYPE_CTX],
  });
  const outcomeSubscriptions = new FakeSubscriptionClient();
  const outcomeRuntime = createTestOutcomeRuntime({
    subscriptions: outcomeSubscriptions,
    info: {
      outcomeMeta: () => {
        mocks.outcomeMetaCalls += 1;
        return Promise.resolve(OUTCOME_META);
      },
    },
  });
  const hook = renderHook(() => useSymbolSelector({ outcomeAllowed, isOpen: true }), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, perpsRuntime),
            bindRuntime(spotRuntimeSlot, runtime),
            bindRuntime(outcomeRuntimeSlot, outcomeRuntime),
            // Node 的 Request 不收根相对 URL：给 BFF 一个绝对 origin，请求才走到 stub 的 fetch。
            bindRuntime(
              platformRuntimeSlot,
              createTestPlatformRuntime({ api: new ApiConfig("https://api.test") }),
            ),
          ]}
        >
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    ),
  });
  await waitFor(
    () => {
      expect(rowOf(hook.result.current, "spot:@107")).toBeDefined();
      expect(rowOf(hook.result.current, "perp:BTC")).toBeDefined();
      expect(rowOf(hook.result.current, "perp:ETH")?.display.cells.lastPrice?.text).toBe("100.0");
    },
    { timeout: 5000 },
  );
  return Object.assign(hook, { outcomeSubscriptions, perpsRuntime });
}

/** 推一帧新的全市场 perp ctx（按 universe 顺序 BTC, ETH）。 */
function pushPerpCtxs(runtime: TestPerpsRuntime, ctxs: ReadonlyArray<ReturnType<typeof perpCtx>>) {
  runtime.sdk.push("allDexsAssetCtxs", undefined, { ctxs: [["", ctxs]] });
}

/** 换市值覆盖表：改 BFF 回包后重拉（未变的查询经结构共享保持原引用）。 */
async function serveMarketCaps(marketCaps: Record<string, string>): Promise<void> {
  mocks.marketCaps = marketCaps;
  await act(async () => {
    await queryClient.refetchQueries();
    // React Query 的订阅通知经 setTimeout(0) 批量派发：再让一拍，确保重拉结果已渲染。
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function rowOf(result: UseSymbolSelectorResult, key: string): SelectorRow | undefined {
  return result.selection.rows.find((row) => row.key === key);
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify({ marketCaps: mocks.marketCaps }))),
  );
  mocks.spotTokens = [];
  mocks.perpCollateralToken = 0;
  mocks.outcomeMetaCalls = 0;
  mocks.marketCaps = {};
  mocks.selectorRowEntry.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("useSymbolSelector 组合 + display 投影", () => {
  it("只有一个 entry 换新：仅该行新对象，其余行 ===", async () => {
    const hook = await mount();
    const before = hook.result.current;

    // 新一帧只有 ETH 的 ctx 变了：BTC 的 ctx 字段全等（新对象），条目应原样复用。
    act(() => pushPerpCtxs(hook.perpsRuntime, [perpCtx("100", "9000"), perpCtx("130", "8000")]));
    await waitFor(() =>
      expect(rowOf(hook.result.current, "perp:ETH")?.display.cells.lastPrice?.text).toBe("130.0"),
    );

    const after = hook.result.current;
    expect(rowOf(after, "perp:ETH")).not.toBe(rowOf(before, "perp:ETH"));
    expect(rowOf(after, "perp:ETH")?.display.cells.lastPrice?.text).toBe("130.0");
    expect(rowOf(after, "perp:BTC")).toBe(rowOf(before, "perp:BTC"));
    expect(rowOf(after, "spot:@107")).toBe(rowOf(before, "spot:@107"));
  });

  it("perp 行的抵押币符号取自 spot 包根的 token 表（perps 不依赖 spot）", async () => {
    // 主 DEX 抵押币摆成 token 360：它的符号只在 spot token 表里，perp 行能显示即说明符号表经壳注入。
    mocks.perpCollateralToken = 360;
    mocks.spotTokens = [
      {
        name: "USDH",
        displayName: "USDH",
        index: 360,
        tokenId: "0x360",
        szDecimals: 2,
        weiDecimals: 8,
        evmContract: null,
        isHyperEvmNative: false,
      },
    ];
    const hook = await mount();
    await waitFor(() => expect(rowOf(hook.result.current, "perp:BTC")?.display.quote).toBe("USDH"));
  });

  it("市值覆盖表整表换新：只有命中覆盖项变了的行重投影", async () => {
    const hook = await mount();
    const before = hook.result.current;

    // 覆盖表整表换新但没命中 HYPE：spot 行保持同一引用（每次回包都是新 BigNumber，
    // 故「命中项未变」只能用未命中的行钉，命中行的值相等也会重投影）。
    await serveMarketCaps({ PURR: "1" });
    expect(rowOf(hook.result.current, "spot:@107")).toBe(rowOf(before, "spot:@107"));

    await serveMarketCaps({ HYPE: "5000000000", PURR: "1" });
    const spotRow = rowOf(hook.result.current, "spot:@107");
    expect(spotRow).not.toBe(rowOf(before, "spot:@107"));
    expect(spotRow?.display.cells.marketCap?.text).toBe("$5.00B");
    expect(rowOf(hook.result.current, "perp:BTC")).toBe(rowOf(before, "perp:BTC"));
  });

  it("只换关键词：条目不重组，只重跑 selectMarkets", async () => {
    const hook = await mount();
    mocks.selectorRowEntry.mockClear();

    act(() => hook.result.current.setKeyword("eth"));

    expect(hook.result.current.selection.rows.map((row) => row.key)).toEqual(["perp:ETH"]);
    expect(mocks.selectorRowEntry).not.toHaveBeenCalled();
  });

  it("Outcome 关掉：outcome hook 收 inactive demand，拼接时跳过", async () => {
    const hook = await mount(false);
    // inactive demand：不拉 outcome 名单、不订实时市场数据。
    expect(mocks.outcomeMetaCalls).toBe(0);
    expect(hook.outcomeSubscriptions.opened).toEqual([]);
    act(() => hook.result.current.setKeyword("binary"));
    expect(hook.result.current.selection.rows).toEqual([]);
  });

  it("Outcome 开：outcome 行进列表", async () => {
    const hook = await mount(true);
    await waitFor(() => expect(mocks.outcomeMetaCalls).toBeGreaterThan(0));
    // outcome 行要 meta + 实时市场数据（ctx / mids 首帧）都到：订阅建立后推一帧。
    await act(async () => {
      hook.outcomeSubscriptions.push("spotAssetCtxs", undefined, [
        { coin: "#420", markPx: "0.6", dayNtlVlm: "0", circulatingSupply: "0" },
        { coin: "#421", markPx: "0.4", dayNtlVlm: "0", circulatingSupply: "0" },
      ]);
      hook.outcomeSubscriptions.push("allMids", undefined, {
        mids: { "#420": "0.6", "#421": "0.4" },
      });
    });
    // outcome 不进 All tab（membership 规则）：经搜索进列表。
    act(() => hook.result.current.setKeyword("binary"));
    // 定位串 = 规范 OutcomeSlug（ADR-0162）。
    await waitFor(() =>
      expect(rowOf(hook.result.current, "outcome:standalone:42")?.display.target).toEqual({
        kind: "outcome",
        key: "binary-yes",
      }),
    );
  });
});

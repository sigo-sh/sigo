import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, selectSpotMarket, SpotMarket } from "@sigla/spot/testing";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { SpotMarketHeaderView } from "./SpotMarketHeaderView";

const originalNetwork = platformRuntime.network.getCurrentNetwork();

const mocks = vi.hoisted(() => ({
  midPx: "28.626" as string | null,
  markPx: "31.999",
  prevDayPx: "27.16",
  dayNtlVlm: "128429.51968",
  circulatingSupply: "1000000",
  contractAddress: "0x7317beb7cceed72ef0b346074cc8e7ab" as string | null,
  marketReady: true,
  moreInfoLinks: undefined as { x?: string; telegram?: string; website?: string } | undefined,
}));

// 真 hook（`useActiveSpotMarket` / `useSpotTicker` / `useSpotTokenLinks`）跑在 fake spot runtime 上：
// 元数据给一个 HYPE/USDC 市场，ctx 经 `activeSpotAssetCtx` 首帧推入，外链经 annotation 读口摆设。
let currentRuntime: ReturnType<typeof createTestSpotRuntime> | undefined;

function spotRuntime() {
  const market = new SpotMarket({
    name: "HYPE",
    tokenIdx: mocks.contractAddress === null ? 0 : 1,
    assetIndex: 1,
    wsCoin: "@1",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: mocks.contractAddress ?? "",
    isCanonical: false,
    isStrict: true,
  });
  const runtime = createTestSpotRuntime({
    markets: mocks.marketReady ? [market] : [],
    assetCtxs: [
      {
        coin: "@1",
        markPx: mocks.markPx,
        prevDayPx: mocks.prevDayPx,
        dayNtlVlm: mocks.dayNtlVlm,
        midPx: mocks.midPx,
        circulatingSupply: mocks.circulatingSupply,
      },
    ],
  });
  const links = mocks.moreInfoLinks;
  runtime.info.getTokenAnnotationLinks = () => Promise.resolve(links);
  currentRuntime = runtime;
  return runtime;
}

function renderHeader() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindPlatformRuntime(), bindRuntime(spotRuntimeSlot, spotRuntime())]}
      >
        <SpotMarketHeaderView />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

describe("SpotMarketHeaderView", () => {
  beforeEach(() => {
    selectSpotMarket("HYPE/USDC");
  });

  afterEach(() => {
    cleanup();
    mocks.midPx = "28.626";
    mocks.markPx = "31.999";
    mocks.prevDayPx = "27.16";
    mocks.dayNtlVlm = "128429.51968";
    mocks.circulatingSupply = "1000000";
    mocks.contractAddress = "0x7317beb7cceed72ef0b346074cc8e7ab";
    mocks.marketReady = true;
    mocks.moreInfoLinks = undefined;
    platformRuntime.network.switchNetwork(originalNetwork);
    Reflect.deleteProperty(document, "execCommand");
  });

  it("显示 mid price 与 Price 标签，同时保留 mark price 口径的 24h Change", async () => {
    renderHeader();

    expect(await screen.findByText("28.626")).toBeTruthy();
    expect(screen.getByText("Price")).toBeTruthy();
    expect(screen.queryByText("31.999")).toBeNull();
    expect(screen.getByText("+4.839 / +17.82%")).toBeTruthy();
  });

  it("24h Volume 与 Market Cap 使用完整千分位数字和 USDC 后缀", async () => {
    mocks.dayNtlVlm = "128393.85";
    mocks.markPx = "11986.28029";
    mocks.circulatingSupply = "1000000";

    renderHeader();

    expect(await screen.findByText("128,393.85 USDC")).toBeTruthy();
    expect(screen.getByText("11,986,280,290 USDC")).toBeTruthy();
    expect(screen.queryByText("$128393.85")).toBeNull();
    expect(screen.queryByText("$11.99B")).toBeNull();
  });

  it.each([
    { markPx: "59.5", prevDayPx: "32.89", expected: "+26.610 / +80.91%", className: "text-long" },
    {
      markPx: "4.5678",
      prevDayPx: "4.6135",
      expected: "-0.0457 / -0.99%",
      className: "text-short",
    },
    {
      markPx: "4.5678",
      prevDayPx: "4.5678",
      expected: "+0.0000 / +0.00%",
      className: "text-foreground",
    },
    {
      markPx: "10001",
      prevDayPx: "1",
      expected: "+10,000 / +1,000,000.00%",
      className: "text-long",
    },
  ])(
    "24h Change 对 $expected 补尾零、同号且按日变着色",
    async ({ markPx, prevDayPx, expected, className }) => {
      mocks.markPx = markPx;
      mocks.prevDayPx = prevDayPx;

      renderHeader();

      // 着色类挂在 MarketStatCell 的值格上；文本外恒包一层 FreshnessMark（fresh 时 display:contents，树形三态恒定），
      // 所以按值格 testid 断言着色，而不是断言最内层文本节点。
      const text = await screen.findByText(expected);
      const value = screen.getByTestId("spot-market-24h-change-value");
      expect(within(value).getByText(expected)).toBe(text);
      expect(value.classList.contains(className)).toBe(true);
    },
  );

  it("Contract 使用缩写展示，explorer 与复制操作使用完整 identity", async () => {
    platformRuntime.network.switchNetwork("testnet");
    let copiedText: string | null = null;
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        copiedText = document.getSelection()?.toString() ?? null;
        return true;
      },
    });

    renderHeader();

    const contract = "0x7317beb7cceed72ef0b346074cc8e7ab";
    expect((await screen.findByText("0x7317...e7ab")).getAttribute("title")).toBe(contract);
    expect(screen.getByRole("link", { name: "View on explorer" }).getAttribute("href")).toBe(
      `https://app.hyperliquid-testnet.xyz/explorer/token/${contract}`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy contract" }));
    expect(copiedText).toBe(contract);
  });

  it("market metadata 缺失时 Contract 保持占位且不生成操作", () => {
    mocks.marketReady = false;

    renderHeader();

    expect(screen.getByText("Contract")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "View on explorer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy contract" })).toBeNull();
  });

  it("mid price 缺失时显示占位符，不回退到 mark price", async () => {
    mocks.midPx = null;
    renderHeader();

    // 等 ctx 首帧落地（24h Change 出数）再断言 Price 格仍是占位。
    await screen.findByText("+4.839 / +17.82%");
    expect(screen.getAllByText("—")).not.toHaveLength(0);
    expect(screen.queryByText("31.999")).toBeNull();
  });

  it("命中 More Info 外链时显示 X / Website 图标链接，顺序固定", async () => {
    mocks.moreInfoLinks = { x: "https://x.com/Hypurr", website: "https://hypurr.fun/" };
    renderHeader();

    expect(await screen.findByText("More Info")).toBeTruthy();
    expect(screen.getByRole("link", { name: "X" }).getAttribute("href")).toBe(
      "https://x.com/Hypurr",
    );
    expect(screen.getByRole("link", { name: "Website" }).getAttribute("href")).toBe(
      "https://hypurr.fun/",
    );
    expect(screen.queryByRole("link", { name: "Telegram" })).toBeNull();
  });

  it("无 More Info 外链时不渲染该格", async () => {
    mocks.moreInfoLinks = undefined;
    renderHeader();

    await screen.findByText("28.626");
    expect(screen.queryByText("More Info")).toBeNull();
  });
});

// 新鲜度三态（ADR-0324，SIG-182）：Price / 24h Change 同源 activeSpotAssetCtx，断流时标陈旧，渲染原语同 perps 头部。
describe("SpotMarketHeaderView 新鲜度", () => {
  beforeEach(() => {
    selectSpotMarket("HYPE/USDC");
  });
  afterEach(() => cleanup());

  const marks = (state: string) => document.querySelectorAll(`[data-freshness="${state}"]`);

  it("fresh：无标记", async () => {
    renderHeader();
    expect(await screen.findByText("28.626")).toBeTruthy();
    expect(marks("stale")).toHaveLength(0);
    expect(marks("lost")).toHaveLength(0);
  });

  it("🔴 activeSpotAssetCtx 订阅瞬时失效 ⇒ Price 与 24h Change 标 Delayed，数值仍在", async () => {
    renderHeader();
    expect(await screen.findByText("28.626")).toBeTruthy();
    await act(async () => {
      currentRuntime?.sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "@1" },
        new WebSocketRequestError("Request timed out after 10000 ms", { request: {} }),
      );
    });
    expect(await screen.findAllByLabelText("Delayed")).toHaveLength(2);
    expect(marks("stale")).toHaveLength(2);
    expect(screen.getByText("28.626")).toBeTruthy();
  });

  it("🔴 订阅被非瞬时丢弃 ⇒ 标 Live updates lost", async () => {
    renderHeader();
    expect(await screen.findByText("28.626")).toBeTruthy();
    await act(async () => {
      currentRuntime?.sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "@1" },
        new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} }),
      );
    });
    expect(await screen.findAllByLabelText("Live updates lost")).toHaveLength(2);
    expect(marks("lost")).toHaveLength(2);
  });
});

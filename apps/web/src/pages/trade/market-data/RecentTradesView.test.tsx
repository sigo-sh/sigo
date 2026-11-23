import type { ReactElement } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx, type PerpTrade } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { shortenAddress, type Address } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";

import { RecentTradesList, RecentTradesView } from "./RecentTradesView";

const mocks = vi.hoisted(() => ({
  openTrader: vi.fn(),
}));

vi.mock("@/platform/routing/useOpenTrader", async () => {
  const { shortenAddress: shorten } = await import("@sigla/shared-kernel");
  return {
    useOpenTrader: () => mocks.openTrader,
    useTraderHref: () => (address: Address) => `/localized/traders/${address}`,
    useRecentTradeTraderLinks: () => ({
      getTraderHref: (address: Address) => `/localized/traders/${address}`,
      onOpenTrader: (address: Address) => {
        mocks.openTrader({ address });
      },
      formatTraderAddress: shorten,
    }),
  };
});

/** HL `recentTrades` / `trades` wire（真 mapper 解码成 PerpTrade）。 */
interface TradeWire {
  readonly coin: string;
  readonly side: "B" | "A";
  readonly px: string;
  readonly sz: string;
  readonly hash: string;
  readonly time: number;
  readonly tid: number;
  readonly users?: ReadonlyArray<string>;
}

/**
 * 真 `useRecentTrades` / `useOrderBookPriceFormatterState` 跑在 fake perps runtime 上：
 * 成交首读走 `info.recentTrades`（返回 = ready / empty，reject = failed，永不 resolve = loading），
 * 参考 mid 走 `activeAssetCtx` 帧（`mid` 摆设 = 订阅即推，迟到用 {@link pushMid}）。
 */
const seed = {
  mid: undefined as string | undefined,
  recentTrades: vi.fn<(params: { coin: string }) => unknown>(),
};
let perps: TestPerpsRuntime | undefined;

function midCtx(midPx: string): AssetCtx {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: midPx,
    markPx: midPx,
    midPx,
    oraclePx: midPx,
    premium: null,
  };
}

function perpsRuntime(coin: string): TestPerpsRuntime {
  perps ??= createTestPerpsRuntime({
    ...(seed.mid === undefined ? {} : { assetCtxs: { [coin]: midCtx(seed.mid) } }),
    info: { recentTrades: (params: { coin: string }) => seed.recentTrades(params) },
  });
  return perps;
}

function withPerps(coin: string, ui: ReactElement): ReactElement {
  const runtime = perpsRuntime(coin);
  return (
    <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
      {ui}
    </RuntimeRegistryProvider>
  );
}

/** 冲掉订阅建立、首读 resolve 与 rAF 合帧（真时钟）。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

async function renderView(viewMarket: PerpMarket) {
  const ui = () =>
    withPerps(
      viewMarket.coin,
      <I18nProvider i18n={i18n}>
        <RecentTradesView market={viewMarket} />
      </I18nProvider>,
    );
  const view = render(ui());
  await flush();
  return { ...view, rerenderView: () => view.rerender(ui()) };
}

/** 参考 mid 迟到：经 fake SDK 推一帧 `activeAssetCtx`。 */
async function pushMid(coin: string, mid: string): Promise<void> {
  await act(async () => perps?.sdk.push("activeAssetCtx", { coin }, { coin, ctx: midCtx(mid) }));
  await flush();
}

const market = new PerpMarket({
  coin: "kPEPE",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const i18n = setupI18n({ locale: "en", messages: { en: {} } });

const BUYER = "0x1111111111111111111111111111111111111111" satisfies Address;
const SELLER = "0x2222222222222222222222222222222222222222" satisfies Address;

function trade(
  hash: string,
  hasExplorerLink: boolean,
  price = "1902",
  parties: { readonly buyer?: Address; readonly seller?: Address } = {},
) {
  const timestamp = new Date(2026, 7, 20, 9, 8, 7).getTime();
  return {
    coin: "kPEPE",
    price: new BigNumber(price),
    size: new BigNumber("0.5"),
    side: "sell" as const,
    hash,
    timestamp,
    tid: 1,
    identity: `${String(timestamp)}:kPEPE:1`,
    time: timestamp,
    hasExplorerLink,
    ...parties,
  } satisfies PerpTrade;
}

function tradeWire(
  hash: string,
  price = "1902",
  parties: { readonly buyer?: Address; readonly seller?: Address } = {},
  coin = "kPEPE",
  tid = 1,
): TradeWire {
  return {
    coin,
    side: "A",
    px: price,
    sz: "0.5",
    hash,
    time: new Date(2026, 7, 20, 9, 8, 7).getTime(),
    tid,
    ...(parties.buyer === undefined && parties.seller === undefined
      ? {}
      : { users: [parties.buyer ?? "", parties.seller ?? ""] }),
  };
}

const FIRST_HASH = `0x${"1".repeat(64)}`;

describe("RecentTradesView", () => {
  beforeEach(() => {
    perps = undefined;
    seed.mid = undefined;
    seed.recentTrades.mockReset();
    seed.recentTrades.mockImplementation(() => [tradeWire(FIRST_HASH)]);
    mocks.openTrader.mockClear();
  });

  it("compact 整列按当前参考价定精度，跨价格量级也不逐值改位数", async () => {
    seed.mid = "10000";
    seed.recentTrades.mockImplementation(() => [
      tradeWire(FIRST_HASH, "9999"),
      tradeWire(`0x${"2".repeat(64)}`, "10001", {}, "kPEPE", 2),
    ]);
    await renderView(market);
    expect(
      screen
        .getAllByTestId("recent-trade-row")
        .map((row) => within(row).getAllByRole("cell")[0]?.textContent),
    ).toEqual(["9,999", "10,001"]);
  });

  it.each([
    ["ETH", 4, "2620.05", "2620", "2,620.0", "Size (ETH)"],
    ["BTC", 5, "65000.5", "65000", "65,000", "Size (BTC)"],
    ["xyz:TSLA", 3, "376.77", "376.77", "376.77", "Size (TSLA)"],
  ] as const)(
    "compact %s 使用当前 reference 的官方显示精度",
    async (coin, szDecimals, mid, price, expected, sizeHeader) => {
      seed.mid = mid;
      seed.recentTrades.mockImplementation(() => [tradeWire(FIRST_HASH, price, {}, coin)]);
      const market = new PerpMarket({
        coin,
        szDecimals,
        assetIndex: 1,
        maxLeverage: 20,
        onlyIsolated: false,
        isDelisted: false,
      });
      await renderView(market);
      expect(screen.getAllByRole("columnheader")[1]?.textContent).toBe(sizeHeader);
      expect(
        within(screen.getByTestId("recent-trade-row")).getAllByRole("cell")[0]?.textContent,
      ).toBe(expected);
    },
  );

  it("compact 成交已到但参考价未到时不出价格，参考价首帧与稳态一致", async () => {
    const view = await renderView(market);
    expect(screen.queryByTestId("recent-trade-row")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading");
    await pushMid("kPEPE", "1902.05");
    expect(
      within(screen.getByTestId("recent-trade-row")).getAllByRole("cell")[0]?.textContent,
    ).toBe("1,902.0");
    view.rerenderView();
    expect(
      within(screen.getByTestId("recent-trade-row")).getAllByRole("cell")[0]?.textContent,
    ).toBe("1,902.0");
  });

  it("compact 参考价未到时仍能看到失败并重试", async () => {
    // 首读 reject 且 WS 未推 ⇒ 真 feed 落 failed；Retry 经 feed.retry 重启 = 再发一次首读。
    seed.recentTrades.mockImplementation(() => Promise.reject(new Error("boom")));
    await renderView(market);
    expect(seed.recentTrades).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    await flush();
    expect(seed.recentTrades).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("recent-trade-row")).toBeNull();
  });

  it("compact 参考价未到不覆盖真实空成交", async () => {
    seed.recentTrades.mockImplementation(() => []);
    await renderView(market);
    expect(screen.getByRole("status").textContent).toBe("No data yet");
  });

  it("成交行菜单的 href 来自 useTraderHref，不自拼路由", async () => {
    seed.mid = "1902.05";
    seed.recentTrades.mockImplementation(() => [
      tradeWire(FIRST_HASH, "1902", { buyer: BUYER, seller: SELLER }),
    ]);
    await renderView(market);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Open buyer or seller" }), {
      button: 0,
      ctrlKey: false,
    });
    const seller = screen.getByRole("menuitem", { name: `Seller ${shortenAddress(SELLER)}` });
    const buyer = screen.getByRole("menuitem", { name: `Buyer ${shortenAddress(BUYER)}` });
    expect(seller.tagName).toBe("A");
    expect(seller.getAttribute("href")).toBe(`/localized/traders/${SELLER}`);
    expect(buyer.getAttribute("href")).toBe(`/localized/traders/${BUYER}`);
    fireEvent.click(seller);
    expect(mocks.openTrader).toHaveBeenCalledWith({ address: SELLER });
  });
});

describe("RecentTradesList", () => {
  it("compact failed 提供 Retry，进入 loading 后不再显示", () => {
    const onRetry = vi.fn();
    const view = render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          status="failed"
          trades={[]}
          onRetry={onRetry}
          getExplorerTxUrl={String}
        />
      </I18nProvider>,
    );
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    view.rerender(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          status="loading"
          trades={[]}
          onRetry={onRetry}
          getExplorerTxUrl={String}
        />
      </I18nProvider>,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("renders the mobile web header and row cells in Price, Size, Time order", () => {
    render(
      <>
        <style>{`.uppercase { text-transform: uppercase; }`}</style>
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
            market={market}
            onRetry={vi.fn()}
            status="ready"
            getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
            trades={[trade("0xresponsive", true)]}
          />
        </I18nProvider>
      </>,
    );

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(
      within(rows[0]!)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Price", "Size (kPEPE)", "Time"]);
    expect(getComputedStyle(rows[0]!).textTransform).not.toBe("uppercase");
    expect(
      within(rows[1]!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["1,902.0", "0.5000", "09:08:07"]);

    expect(rows[0]!.className.split(" ")).toContain("grid-cols-[20%_40%_40%]");
    expect(rows[1]!.className.split(" ")).toEqual(
      expect.arrayContaining(["grid-cols-[20%_40%_40%]", "h-[24.5px]"]),
    );

    const headers = within(rows[0]!).getAllByRole("columnheader");
    expect(headers[0]!.className.split(" ")).toContain("text-left");
    expect(headers[1]!.className.split(" ")).toContain("text-right");
    expect(headers[2]!.className.split(" ")).toContain("text-right");

    const cells = within(rows[1]!).getAllByRole("cell");
    expect(cells[0]!.className.split(" ")).toContain("text-left");
    expect(cells[1]!.className.split(" ")).toContain("text-right");
    expect(cells[2]!.className.split(" ")).toContain("text-right");

    const link = within(cells[2]!).getByRole("link", { name: "View transaction" });
    expect(link.getAttribute("href")).toBe(
      platformRuntime.network.getExplorerTxUrl("0xresponsive"),
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  // 半位样本锁方向：成交价是只读镜像，按官方口径 HALF_UP（ADR-0134 门 1）；FLOOR 会印 1,902.0。
  it("成交价半位 1902.05 → HALF_UP 1,902.1", () => {
    render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          onRetry={vi.fn()}
          status="ready"
          getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
          trades={[trade("0xhalf", true, "1902.05")]}
        />
      </I18nProvider>,
    );

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(within(rows[1]!).getAllByRole("cell")[0]!.textContent).toBe("1,902.1");
  });

  it.each(["", "0x0", `0x${"0".repeat(64)}`])(
    "hash=%j 时不渲染链接也不生成 explorer URL",
    (hash) => {
      const getExplorerTxUrl = vi.fn((txHash: string) =>
        platformRuntime.network.getExplorerTxUrl(txHash),
      );
      render(
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
            market={market}
            onRetry={vi.fn()}
            status="ready"
            trades={[trade(hash, false)]}
            getExplorerTxUrl={getExplorerTxUrl}
          />
        </I18nProvider>,
      );

      expect(screen.queryByRole("link", { name: "View transaction" })).toBeNull();
      expect(getExplorerTxUrl).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["loading", "status", "Loading"],
    ["failed", "alert", "Something went wrong fetching this data."],
    ["empty", "status", "No data yet"],
  ] as const)("%s 状态有可访问文案", (status, role, message) => {
    render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          onRetry={vi.fn()}
          status={status}
          trades={[]}
          getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
        />
      </I18nProvider>,
    );

    expect(screen.getByRole(role).textContent).toContain(message);
  });

  it("注入端口后鼠标和键盘都能打开买方/卖方，href 用端口给出的路径", () => {
    const onOpenTrader = vi.fn();
    const links = {
      getTraderHref: (address: Address) => `/traders/${address}`,
      onOpenTrader,
      formatTraderAddress: shortenAddress,
    };
    render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          onRetry={vi.fn()}
          status="ready"
          getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
          trades={[trade("0xparties", true, "1902", { buyer: BUYER, seller: SELLER })]}
          traderLinks={links}
        />
      </I18nProvider>,
    );
    const row = screen.getByTestId("recent-trade-row");
    expect(row.className.split(" ")).toContain("hover:bg-fill-3");
    fireEvent.keyDown(screen.getByRole("button", { name: "Open buyer or seller" }), {
      key: "Enter",
    });
    const seller = screen.getByRole("menuitem", { name: `Seller ${shortenAddress(SELLER)}` });
    expect(seller.tagName).toBe("A");
    expect(seller.getAttribute("href")).toBe(`/traders/${SELLER}`);
    expect(
      screen.getByRole("menuitem", { name: `Buyer ${shortenAddress(BUYER)}` }).getAttribute("href"),
    ).toBe(`/traders/${BUYER}`);
    fireEvent.click(seller);
    expect(onOpenTrader).toHaveBeenCalledWith(SELLER);
  });

  it("买卖方都空时行不可点；点 explorer 不打开菜单", () => {
    const links = {
      getTraderHref: (address: Address) => `/traders/${address}`,
      onOpenTrader: vi.fn(),
      formatTraderAddress: shortenAddress,
    };
    const { rerender } = render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          onRetry={vi.fn()}
          status="ready"
          getExplorerTxUrl={(hash) => `/explorer/${hash}`}
          trades={[trade("0xempty", true)]}
          traderLinks={links}
        />
      </I18nProvider>,
    );
    expect(screen.queryByRole("button", { name: "Open buyer or seller" })).toBeNull();
    expect(screen.getByTestId("recent-trade-row").className).not.toContain("hover:bg-fill-3");

    rerender(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          formatPrice={market.createOfficialPriceFormatterForDisplay("1902.05")}
          market={market}
          onRetry={vi.fn()}
          status="ready"
          getExplorerTxUrl={(hash) => `/explorer/${hash}`}
          trades={[trade("0xlinked", true, "1902", { seller: SELLER })]}
          traderLinks={links}
        />
      </I18nProvider>,
    );
    const explorer = screen.getByRole("link", { name: "View transaction" });
    const trigger = screen.getByRole("button", { name: "Open buyer or seller" });
    expect(trigger.contains(explorer)).toBe(false);
    fireEvent.click(explorer);
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(explorer.getAttribute("href")).toBe("/explorer/0xlinked");
  });
});

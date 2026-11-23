// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { NetworkConfig, type Address } from "@sigla/shared-kernel";

import type { MarketConfig } from "../types";
import { RecentTradesList } from "./RecentTradesList";

function trade({
  hash = "0xrow",
  identity = "1787190000000:kPEPE:1",
  hasExplorerLink = true,
}: {
  hash?: string;
  identity?: string;
  hasExplorerLink?: boolean;
} = {}) {
  return {
    px: "28",
    sz: "12",
    side: "buy" as const,
    hash,
    time: new Date(2026, 7, 20, 9, 8, 7).getTime(),
    identity,
    hasExplorerLink,
  };
}

const market: MarketConfig = {
  baseCoin: "kPEPE",
  quoteCoin: "USDC",
  formatOfficialPrice: (value) => `price:${value}`,
  formatSize: (value) => `size:${value}`,
  formatOrderBookQuoteValue: (value: BigNumber) => value.toFixed(),
};
const i18n = setupI18n({ locale: "en", messages: { en: {} } });
describe("RecentTradesList", () => {
  it.each([
    ["xyz:TSLA", "376.77", 2, "376.77"],
    ["Shares", "0.685", 5, "0.68500"],
  ] as const)(
    "宽屏 %s 成交价格原样消费注入的整列 formatter",
    (baseCoin, px, decimals, expected) => {
      render(
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            market={{
              ...market,
              baseCoin,
              formatOfficialPrice: (value) => new BigNumber(value).toFormat(decimals),
            }}
            trades={[{ ...trade(), px }]}
            getExplorerTxUrl={String}
          />
        </I18nProvider>,
      );
      const row = within(screen.getByRole("table")).getAllByRole("row")[1];
      expect(row).toBeDefined();
      expect(within(row!).getAllByRole("cell")[0]?.textContent).toBe(expected);
    },
  );
  it("仅 failed 显示可访问 Retry，点击请求新的 attempt", () => {
    const onRetry = vi.fn();
    const view = render(
      <I18nProvider i18n={i18n}>
        <RecentTradesList
          market={market}
          trades={[]}
          status="failed"
          onRetry={onRetry}
          getExplorerTxUrl={String}
        />
      </I18nProvider>,
    );
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    for (const status of ["loading", "empty", "ready"] as const) {
      view.rerender(
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            market={market}
            trades={[]}
            status={status}
            onRetry={onRetry}
            getExplorerTxUrl={String}
          />
        </I18nProvider>,
      );
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    }
  });
  it("renders header and row cells in Price, Size, Time order", () => {
    render(
      <>
        <style>{`.uppercase { text-transform: uppercase; }`}</style>
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            market={market}
            getExplorerTxUrl={(hash) => `/explorer/tx/${hash}`}
            trades={[trade()]}
          />
        </I18nProvider>
      </>,
    );

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    const [headerRow, tradeRow] = rows;
    if (!headerRow || !tradeRow) throw new Error("期望成交表包含表头与一行成交");
    expect(
      within(headerRow)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Price", "Size (kPEPE)", "Time"]);
    expect(getComputedStyle(headerRow).textTransform).not.toBe("uppercase");
    expect(
      within(tradeRow)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["price:28", "size:12", "09:08:07"]);

    expect(headerRow.className.split(" ")).toContain("grid-cols-[20%_40%_40%]");
    expect(tradeRow.className.split(" ")).toEqual(
      expect.arrayContaining(["grid-cols-[20%_40%_40%]", "h-[24.5px]"]),
    );

    const headers = within(headerRow).getAllByRole("columnheader");
    const [priceHeader, sizeHeader, timeHeader] = headers;
    if (!priceHeader || !sizeHeader || !timeHeader) throw new Error("期望三个成交表头");
    expect(priceHeader.className.split(" ")).toContain("text-left");
    expect(sizeHeader.className.split(" ")).toContain("text-right");
    expect(timeHeader.className.split(" ")).toContain("text-right");

    const cells = within(tradeRow).getAllByRole("cell");
    const [priceCell, sizeCell, timeCell] = cells;
    if (!priceCell || !sizeCell || !timeCell) throw new Error("期望三个成交单元格");
    expect(priceCell.className.split(" ")).toContain("text-left");
    expect(sizeCell.className.split(" ")).toContain("text-right");
    expect(timeCell.className.split(" ")).toContain("text-right");
  });

  it.each([
    ["ETH", "en"],
    ["kPEPE", "zh-CN"],
  ])("逐字保留 base coin %s，不受 locale %s 或样式改写", (baseCoin, locale) => {
    const localeI18n = setupI18n({ locale, messages: { [locale]: {} } });
    render(
      <>
        <style>{`.uppercase { text-transform: uppercase; }`}</style>
        <I18nProvider i18n={localeI18n}>
          <RecentTradesList
            market={{ ...market, baseCoin }}
            getExplorerTxUrl={(hash) => `/explorer/tx/${hash}`}
            trades={[]}
          />
        </I18nProvider>
      </>,
    );

    const headerRow = within(screen.getByRole("table")).getAllByRole("row")[0];
    if (!headerRow) throw new Error("期望成交表头");
    expect(
      within(headerRow).getByRole("columnheader", { name: `Size (${baseCoin})` }),
    ).toBeTruthy();
    expect(getComputedStyle(headerRow).textTransform).not.toBe("uppercase");
  });

  it.each([
    ["mainnet", "https://app.hyperliquid.xyz/explorer/tx/0xshared"],
    ["testnet", "https://app.hyperliquid-testnet.xyz/explorer/tx/0xshared"],
  ] as const)(
    "renders one accessible %s explorer link per trade without deduplicating shared hashes",
    (network, href) => {
      const config = new NetworkConfig(null);
      config.switchNetwork(network);
      render(
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            market={market}
            getExplorerTxUrl={(hash) => config.getExplorerTxUrl(hash)}
            trades={[
              trade({ hash: "0xshared", identity: "1:ETH:1" }),
              {
                ...trade({ hash: "0xshared", identity: "2:ETH:2" }),
                px: "29",
                sz: "13",
                side: "sell" as const,
                time: 2,
              },
            ]}
          />
        </I18nProvider>,
      );

      const links = screen.getAllByRole("link", { name: "View transaction" });
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link.getAttribute("href")).toBe(href);
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      }
    },
  );

  it.each(["", "0x0", `0x${"0".repeat(64)}`])(
    "hash=%j 时不渲染 Explorer link 或生成 URL",
    (hash) => {
      const getExplorerTxUrl = vi.fn((txHash: string) => `/explorer/tx/${txHash}`);
      render(
        <I18nProvider i18n={i18n}>
          <RecentTradesList
            market={market}
            getExplorerTxUrl={getExplorerTxUrl}
            trades={[trade({ hash, hasExplorerLink: false })]}
          />
        </I18nProvider>,
      );

      expect(screen.queryByRole("link", { name: "View transaction" })).toBeNull();
      expect(getExplorerTxUrl).not.toHaveBeenCalled();
    },
  );
});

const BUYER = "0x1111111111111111111111111111111111111111" satisfies Address;
const SELLER = "0x2222222222222222222222222222222222222222" satisfies Address;

function shorten(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function partyLinks(onOpenTrader = vi.fn()) {
  return {
    getTraderHref: (address: Address) => `/traders/${address}`,
    onOpenTrader,
    formatTraderAddress: shorten,
  };
}

function renderTape(
  trades: ReadonlyArray<ReturnType<typeof trade> & { buyer?: Address; seller?: Address }>,
  traderLinks?: {
    readonly getTraderHref: (address: Address) => string;
    readonly onOpenTrader?: (address: Address) => void;
    readonly formatTraderAddress?: (address: Address) => string;
  },
) {
  render(
    <I18nProvider i18n={i18n}>
      <RecentTradesList
        market={market}
        getExplorerTxUrl={(hash) => `/explorer/tx/${hash}`}
        trades={trades}
        {...(traderLinks === undefined ? {} : { traderLinks })}
      />
    </I18nProvider>,
  );
}

function openParties(method: "pointer" | "keyboard") {
  const trigger = screen.getByRole("button", { name: "Open buyer or seller" });
  if (method === "keyboard") fireEvent.keyDown(trigger, { key: "Enter" });
  else fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}

describe("RecentTradesList trader parties", () => {
  it.each(["pointer", "keyboard"] as const)("%s 打开买方/卖方菜单，href 来自注入端口", (method) => {
    const onOpenTrader = vi.fn();
    renderTape([{ ...trade(), buyer: BUYER, seller: SELLER }], partyLinks(onOpenTrader));
    expect(screen.getByTestId("recent-trade-row").className.split(" ")).toContain(
      "hover:bg-fill-3",
    );

    openParties(method);
    const buyer = screen.getByRole("menuitem", { name: `Buyer ${shorten(BUYER)}` });
    const seller = screen.getByRole("menuitem", { name: `Seller ${shorten(SELLER)}` });
    expect(buyer.tagName).toBe("A");
    expect(seller.tagName).toBe("A");
    expect(buyer.getAttribute("href")).toBe(`/traders/${BUYER}`);
    expect(seller.getAttribute("href")).toBe(`/traders/${SELLER}`);

    fireEvent.click(seller);
    expect(onOpenTrader).toHaveBeenCalledWith(SELLER);
  });

  it("修饰键点击不走 SPA 打开", () => {
    const onOpenTrader = vi.fn();
    renderTape([{ ...trade(), buyer: BUYER, seller: SELLER }], partyLinks(onOpenTrader));
    openParties("pointer");
    fireEvent.click(screen.getByRole("menuitem", { name: `Seller ${shorten(SELLER)}` }), {
      metaKey: true,
    });
    expect(onOpenTrader).not.toHaveBeenCalled();
  });

  it("缺一侧地址时只显示另一侧", () => {
    renderTape([{ ...trade(), seller: SELLER }], partyLinks());
    openParties("keyboard");
    expect(screen.queryByRole("menuitem", { name: /Buyer/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: `Seller ${shorten(SELLER)}` })).toBeTruthy();
  });

  it("买卖方都空时行不可点，也不弹出空菜单", () => {
    renderTape([trade()], partyLinks());
    const row = screen.getByTestId("recent-trade-row");
    expect(screen.queryByRole("button", { name: "Open buyer or seller" })).toBeNull();
    expect(row.className).not.toContain("hover:bg-fill-3");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("不传 href 端口时即使有地址也保持原样", () => {
    renderTape([{ ...trade(), buyer: BUYER, seller: SELLER }]);
    expect(screen.queryByRole("button", { name: "Open buyer or seller" })).toBeNull();
    expect(screen.getByTestId("recent-trade-row").className).not.toContain("hover:bg-fill-3");
  });

  it("未注入缩写时菜单显示完整地址", () => {
    renderTape([{ ...trade(), buyer: BUYER }], {
      getTraderHref: (address) => `/traders/${address}`,
    });
    openParties("keyboard");
    expect(screen.getByRole("menuitem", { name: `Buyer ${BUYER}` })).toBeTruthy();
  });

  it("点 explorer 图标不打开买卖方菜单", () => {
    renderTape([{ ...trade(), buyer: BUYER, seller: SELLER }], partyLinks());
    const explorer = screen.getByRole("link", { name: "View transaction" });
    const trigger = screen.getByRole("button", { name: "Open buyer or seller" });
    expect(trigger.contains(explorer)).toBe(false);
    expect(explorer.getAttribute("href")).toBe("/explorer/tx/0xrow");
    fireEvent.click(explorer);
    fireEvent.pointerDown(explorer, { button: 0, ctrlKey: false });
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});

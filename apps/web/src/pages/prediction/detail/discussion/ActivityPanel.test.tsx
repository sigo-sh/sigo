// @vitest-environment jsdom
/** ActivityPanel —— REST 首屏纯展示、同 transaction 多行、链接安全与四态。 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { type UseEventTradesResult } from "@sigla/prediction";
import { PredictionEventTrade } from "@sigla/prediction/testing";

import { ActivityPanel, type ActivityMarketOption } from "./ActivityPanel";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const TRANSACTION_HASH = "0xd0c4e79c748791500e73180d5ffb7d1dea25639b11aa2f9dbda70f730cd0163d";

function trade(overrides: Partial<ConstructorParameters<typeof PredictionEventTrade>[0]> = {}) {
  return new PredictionEventTrade({
    proxyWallet: "0x1111111111111111111111111111111111111111",
    displayName: { kind: "handle", value: "maker-one" },
    avatarUrl: "https://images.example/maker-one.png",
    side: "BUY",
    assetId: "yes-token",
    price: new BigNumber("0.123"),
    size: new BigNumber("100.07"),
    timestamp: new BigNumber("1786100704"),
    marketTitle: "US announces end of Iranian blockade by August 7, 2026?",
    outcome: "Yes",
    transactionHash: TRANSACTION_HASH,
    ...overrides,
  });
}

function result(overrides: Partial<UseEventTradesResult> = {}): UseEventTradesResult {
  return {
    trades: [],
    isLoading: false,
    isError: false,
    feedStatus: "empty",
    isLive: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    isNextPageError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  };
}

const SINGLE_MARKET: readonly ActivityMarketOption[] = [
  { id: "market-a", label: "Only market", assetIds: ["yes-token", "no-token"] },
];

const MULTI_MARKETS: readonly ActivityMarketOption[] = [
  { id: "market-a", label: "Candidate A", assetIds: ["a-yes", "a-no"] },
  { id: "market-b", label: "Candidate B", assetIds: ["b-yes", "b-no"] },
];

function renderPanel(
  activity: UseEventTradesResult,
  markets: readonly ActivityMarketOption[] = SINGLE_MARKET,
) {
  const ui: ReactNode = (
    <I18nProvider i18n={i18n}>
      <ActivityPanel activity={activity} markets={markets} nowMs={1_786_101_004_000} />
    </I18nProvider>
  );
  return render(ui);
}

describe("ActivityPanel — 行", () => {
  it("🔴 同 transaction 两条互补 outcome 都渲染，不按 transactionHash 去重", () => {
    renderPanel(
      result({
        trades: [
          trade(),
          trade({
            proxyWallet: "0x2222222222222222222222222222222222222222",
            displayName: { kind: "pseudonym", value: "maker-two" },
            avatarUrl: null,
            assetId: "no-token",
            side: "SELL",
            price: new BigNumber("0.877"),
            outcome: "No",
          }),
        ],
      }),
    );

    expect(screen.getAllByTestId("prediction-activity-row")).toHaveLength(2);
    expect(screen.getByText("Bought")).toBeTruthy();
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.getByText("Yes")).toBeTruthy();
    expect(screen.getByText("No")).toBeTruthy();
    expect(screen.getAllByText(/US announces end/)).toHaveLength(2);
  });

  it("完全同形成交也逐行保留且不产生重复 React key", () => {
    const duplicateKeyError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderPanel(result({ trades: [trade(), trade()] }));

    expect(screen.getAllByTestId("prediction-activity-row")).toHaveLength(2);
    expect(
      duplicateKeyError.mock.calls.some(([message]) => String(message).includes("same key")),
    ).toBe(false);
  });

  it("展示 shares、price、entity 派生 USD 与相对时间", () => {
    renderPanel(result({ trades: [trade()] }));

    expect(screen.getByText("100.07 shares")).toBeTruthy();
    expect(screen.getByText("12.3¢")).toBeTruthy();
    expect(screen.getByText("$12.31")).toBeTruthy();
    expect(screen.getByText("5m ago")).toBeTruthy();
  });

  it("profile 与 PolygonScan 在安全新标签页打开；缺图落首字母兜底", () => {
    renderPanel(
      result({
        trades: [trade({ avatarUrl: null })],
      }),
    );

    const profile = screen.getByRole("link", { name: "maker-one" });
    expect(profile.getAttribute("href")).toBe(
      "https://polymarket.com/profile/0x1111111111111111111111111111111111111111",
    );
    expect(profile.getAttribute("target")).toBe("_blank");
    expect(profile.getAttribute("rel")).toBe("noopener noreferrer");

    const transaction = screen.getByRole("link", { name: "View transaction" });
    expect(transaction.getAttribute("href")).toBe(`https://polygonscan.com/tx/${TRANSACTION_HASH}`);
    expect(transaction.getAttribute("target")).toBe("_blank");
    expect(transaction.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByTestId("prediction-activity-avatar-fallback").textContent).toBe("M");
  });

  it("图片加载失败也诚实降级，不留破图", () => {
    renderPanel(result({ trades: [trade()] }));

    fireEvent.error(screen.getByTestId("prediction-activity-avatar"));

    expect(screen.queryByTestId("prediction-activity-avatar")).toBeNull();
    expect(screen.getByTestId("prediction-activity-avatar-fallback")).toBeTruthy();
  });
});

describe("ActivityPanel — 四态", () => {
  it("loading 出局部骨架，不伪装为空态或 Live", () => {
    renderPanel(result({ isLoading: true }));

    expect(screen.getByTestId("prediction-activity-skeleton")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Loading activity…");
    expect(screen.queryByTestId("prediction-activity-empty")).toBeNull();
    expect(screen.queryByText(/Live/i)).toBeNull();
  });

  it("空态与失败态可区分；失败 Retry 调真实 refetch", () => {
    const retry = vi.fn();
    const { unmount } = renderPanel(result());
    expect(screen.getByTestId("prediction-activity-empty")).toBeTruthy();
    expect(screen.queryByTestId("prediction-activity-error")).toBeNull();
    unmount();

    renderPanel(result({ isError: true, refetch: retry }));
    expect(screen.getByTestId("prediction-activity-error")).toBeTruthy();
    expect(screen.queryByTestId("prediction-activity-empty")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("只按 hook 的可信态显示 Live", () => {
    const { unmount } = renderPanel(result());
    expect(screen.queryByText("Live")).toBeNull();
    unmount();

    renderPanel(result({ isLive: true }));
    expect(screen.getByText("Live")).toBeTruthy();
  });

  it.each([
    ["recovering", "Recovering activity…"],
    ["delayed", "Activity is delayed."],
    ["degraded", "Live updates unavailable."],
  ] as const)("%s 状态保留 confirmed 行且不显示 Live", (feedStatus, label) => {
    renderPanel(result({ trades: [trade()], feedStatus }));

    expect(screen.getByTestId("prediction-activity-row")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(label);
    expect(screen.queryByText("Live")).toBeNull();
  });
});

describe("ActivityPanel — filters", () => {
  it("单 market 隐藏 market selector；多 market 提供 All 与每个已知 market", () => {
    const { unmount } = renderPanel(result({ trades: [trade()] }));
    expect(screen.queryByRole("combobox", { name: "Market" })).toBeNull();
    unmount();

    renderPanel(
      result({
        trades: [
          trade({ assetId: "a-yes" }),
          trade({ assetId: "b-no", displayName: { kind: "handle", value: "maker-two" } }),
        ],
      }),
      MULTI_MARKETS,
    );
    const market = screen.getByRole("combobox", { name: "Market" });
    expect(
      Array.from(market.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["All markets", "Candidate A", "Candidate B"]);

    fireEvent.change(market, { target: { value: "market-b" } });
    expect(screen.getAllByTestId("prediction-activity-row")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "maker-two" })).toBeTruthy();
  });

  it("固定六档 minimum amount 用 BigNumber USD 边界逐档过滤", () => {
    const amounts = ["9", "10", "100", "1000", "10000", "100000"];
    renderPanel(
      result({
        trades: amounts.map((amount, index) =>
          trade({
            assetId: index % 2 === 0 ? "yes-token" : "no-token",
            price: new BigNumber("1"),
            size: new BigNumber(amount),
            proxyWallet: `0x${String(index + 1).padStart(40, "0")}`,
            displayName: { kind: "handle", value: `maker-${index}` },
          }),
        ),
      }),
    );
    const minimum = screen.getByRole("combobox", { name: "Minimum amount" });
    expect(
      Array.from(minimum.querySelectorAll("option")).map((option) => option.textContent),
    ).toEqual(["None", "$10", "$100", "$1k", "$10k", "$100k"]);

    for (const [value, expectedRows] of [
      ["none", 6],
      ["10", 5],
      ["100", 4],
      ["1000", 3],
      ["10000", 2],
      ["100000", 1],
    ] as const) {
      fireEvent.change(minimum, { target: { value } });
      expect(screen.getAllByTestId("prediction-activity-row")).toHaveLength(expectedRows);
    }
  });

  it("窄屏下筛选器可换行，两个 selector 都受容器宽度约束且可操作", () => {
    vi.stubGlobal("innerWidth", 390);
    renderPanel(result({ trades: [trade({ assetId: "a-yes" })] }), MULTI_MARKETS);

    const filters = screen.getByTestId("activity-filters");
    const market = screen.getByRole("combobox", { name: "Market" });
    const minimum = screen.getByRole("combobox", { name: "Minimum amount" });
    expect(filters.classList.contains("flex-wrap")).toBe(true);
    expect(market.classList.contains("max-w-full")).toBe(true);
    expect(minimum.classList.contains("max-w-full")).toBe(true);

    fireEvent.change(market, { target: { value: "market-b" } });
    fireEvent.change(minimum, { target: { value: "100" } });
    expect((market as HTMLSelectElement).value).toBe("market-b");
    expect((minimum as HTMLSelectElement).value).toBe("100");
  });

  it("空筛选结果与整个 event 无成交文案可区分", () => {
    const { unmount } = renderPanel(
      result({ trades: [trade({ assetId: "a-yes" })] }),
      MULTI_MARKETS,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Market" }), {
      target: { value: "market-b" },
    });
    expect(screen.getByText("No activity matches these filters.")).toBeTruthy();
    expect(screen.queryByText("No activity yet.")).toBeNull();
    unmount();

    renderPanel(result());
    expect(screen.getByText("No activity yet.")).toBeTruthy();
  });

  it("event key 切换时 market 与 minimum amount 回到新 feed 默认值", () => {
    const first = result({
      trades: [trade({ assetId: "a-yes", price: new BigNumber("1"), size: new BigNumber("9") })],
    });
    const second = result({ trades: [trade()] });
    const { rerender } = render(
      <I18nProvider i18n={i18n}>
        <ActivityPanel
          key="event-a"
          activity={first}
          markets={MULTI_MARKETS}
          nowMs={1_786_101_004_000}
        />
      </I18nProvider>,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Market" }), {
      target: { value: "market-b" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Minimum amount" }), {
      target: { value: "100" },
    });

    rerender(
      <I18nProvider i18n={i18n}>
        <ActivityPanel
          key="event-b"
          activity={second}
          markets={SINGLE_MARKET}
          nowMs={1_786_101_004_000}
        />
      </I18nProvider>,
    );

    expect(screen.queryByRole("combobox", { name: "Market" })).toBeNull();
    expect(
      (screen.getByRole("combobox", { name: "Minimum amount" }) as HTMLSelectElement).value,
    ).toBe("none");
    expect(screen.getAllByTestId("prediction-activity-row")).toHaveLength(1);
  });

  it("末页显示到底态且没有伪 Load more 按钮", () => {
    renderPanel(result({ trades: [trade()], hasNextPage: false }));

    expect(screen.getByText("You're all caught up.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
  });

  it("sentinel 留在视口时逐页串行续拉，翻页状态切换不重建 observer", () => {
    const fetchNextPage = vi.fn();
    let intersectionCallback: IntersectionObserverCallback | undefined;
    let observerCount = 0;
    class TestIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        observerCount += 1;
        intersectionCallback = callback;
      }
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
    vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
    const { rerender } = renderPanel(
      result({ trades: [trade()], hasNextPage: true, fetchNextPage }),
    );

    expect(screen.getByTestId("prediction-activity-sentinel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
    act(() => {
      intersectionCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as never);
    });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider i18n={i18n}>
        <ActivityPanel
          activity={result({
            trades: [trade()],
            hasNextPage: true,
            isFetchingNextPage: true,
            fetchNextPage,
          })}
          markets={SINGLE_MARKET}
          nowMs={1_786_101_004_000}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading more activity…");
    rerender(
      <I18nProvider i18n={i18n}>
        <ActivityPanel
          activity={result({ trades: [trade()], hasNextPage: true, fetchNextPage })}
          markets={SINGLE_MARKET}
          nowMs={1_786_101_004_000}
        />
      </I18nProvider>,
    );

    expect(observerCount).toBe(1);
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it("翻页失败时停止 sentinel 自动重试并提供显式 Retry", () => {
    const fetchNextPage = vi.fn();
    let intersectionCallback: IntersectionObserverCallback | undefined;
    class TestIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        intersectionCallback = callback;
      }
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
    vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
    const { rerender } = renderPanel(
      result({ trades: [trade()], hasNextPage: true, fetchNextPage }),
    );

    act(() => {
      intersectionCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as never);
    });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider i18n={i18n}>
        <ActivityPanel
          activity={result({
            trades: [trade()],
            hasNextPage: true,
            isNextPageError: true,
            fetchNextPage,
          })}
          markets={SINGLE_MARKET}
          nowMs={1_786_101_004_000}
        />
      </I18nProvider>,
    );

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load more activity.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });
});

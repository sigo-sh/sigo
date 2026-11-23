// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render as renderUi,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import {
  createTestOutcomeRuntime,
  outcomeActiveStore,
  outcomeFavoritesStore,
} from "@sigla/outcome/testing";
import { perpFavoriteMarketEntry, perpsRuntimeSlot } from "@sigla/perps";
import { activePerpMarketStore, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { MarketKind } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  activeSpotMarketStore,
  createTestSpotRuntime,
  spotFavoritesStore,
  SpotMarket,
} from "@sigla/spot/testing";

import { FavoriteBar } from "./FavoriteBar";
import { useFavoriteBarPreferences } from "./favoriteBarPreferences";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
}));

// perp 走真 hook：收藏 / 活跃市场是真 store（beforeEach 摆 ETH），市场元数据由 fake runtime 供给；
// 不摆 ctx ⇒ perp ticker 缺失（本文件只钉 outcome 与 perp / spot 的混排与高亮）。
const perpFavoritesStore = perpFavoriteMarketEntry.store;
// spot 走真 hook：收藏 / 活跃市场是真 store（beforeEach 摆），市场元数据由 fake runtime 供给。
const HYPE = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x1",
  isCanonical: false,
  isStrict: true,
});

const TITLE = "A complete outcome title?";
const outcomeSpec = (outcome: number, name: string) => ({
  outcome,
  name,
  description: "",
  sideSpecs: [{ name: "Yes" }, { name: "No" }],
});
/** question 42（named outcome 42 → Yes coin `#420`）：wire 原样，标题 / slug / 收藏键都由真投影算。 */
const QUESTION_META = {
  outcomes: [outcomeSpec(42, "Current result"), outcomeSpec(43, "Other result")],
  questions: [
    {
      question: 42,
      name: TITLE,
      description: "",
      namedOutcomes: [42, 43],
      settledNamedOutcomes: [],
      fallbackOutcome: 4200,
    },
  ],
};
/** 规范 OutcomeSlug（question 前缀 + 结果名 + 侧名，ADR-0162）。 */
const YES_SLUG = "a-complete-outcome-title-current-result-yes";
const NO_SLUG = "a-complete-outcome-title-current-result-no";
const OTHER_SLOT_SLUG = "a-complete-outcome-title-other-result-yes";

let queryClient = new QueryClient();
let subscriptions = new FakeSubscriptionClient();
let outcomeMeta: unknown = QUESTION_META;
const outcomeMetaCalls = vi.fn();

function RuntimeWrapper({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ markets: [{ coin: "ETH" }] })),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ markets: [HYPE] })),
          bindRuntime(
            outcomeRuntimeSlot,
            createTestOutcomeRuntime({
              subscriptions,
              info: {
                outcomeMeta: () => {
                  outcomeMetaCalls();
                  return Promise.resolve(outcomeMeta);
                },
              },
            }),
          ),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}
const render = (ui: Parameters<typeof renderUi>[0]) => renderUi(ui, { wrapper: RuntimeWrapper });

/** canonical Yes 侧的 activeSpotAssetCtx 帧（收藏栏 ticker 的唯一来源）；等订阅打开再推。 */
async function pushTicker(ctx: { markPx: string; midPx: string; prevDayPx: string }) {
  await waitFor(() => expect(subscriptions.opened).toContain("activeSpotAssetCtx:#420"));
  await act(async () => {
    subscriptions.push(
      "activeSpotAssetCtx",
      { coin: "#420" },
      {
        coin: "#420",
        ctx: { ...ctx, dayNtlVlm: "0", dayBaseVlm: "0", circulatingSupply: "0" },
      },
    );
    // feed 合帧后才发布到展示 store。
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

const outcomeChip = () =>
  screen.findByRole("button", { name: /A complete outcome title/ }, { timeout: 5000 });

function view(currentKind: MarketKind) {
  return (
    <I18nProvider i18n={i18n}>
      <FavoriteBar currentKind={currentKind} onSelectMarket={mocks.select} />
    </I18nProvider>
  );
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  useFavoriteBarPreferences.setState({ mode: "change" });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  subscriptions = new FakeSubscriptionClient();
  outcomeMeta = QUESTION_META;
  outcomeMetaCalls.mockReset();
  activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
  perpFavoritesStore.setState({ keys: ["ETH"] });
  activeSpotMarketStore.setState({ coin: "HYPE/USDC", intent: "push" });
  spotFavoritesStore.setState({ keys: ["@1"] });
  outcomeFavoritesStore.setState({ keys: ["question:42"] });
  outcomeActiveStore.setState({ slug: YES_SLUG, intent: "push" });
  mocks.select.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["perp", "spot", "outcome"] as const)(
  "%s 页混排 Outcome，canonical Yes 同源价/日变与真实 slug 导航",
  async (kind) => {
    render(view(kind));
    // perp / spot / outcome 元数据异步到达：等各边收藏行出现再比混排。
    await screen.findByRole("button", { name: /ETH-USDC/ }, { timeout: 5000 });
    await screen.findByRole("button", { name: /HYPE\/USDC/ }, { timeout: 5000 });
    const item = await outcomeChip();
    await pushTicker({ markPx: "0.7", midPx: "0.123455", prevDayPx: "0.73" });
    const nav = screen.getByTestId("favorite-bar");
    expect(
      [...nav.querySelectorAll("button")]
        .filter((n) => n.getAttribute("role") !== "radio")
        .map((n) => n.firstElementChild?.textContent),
    ).toEqual([TITLE, "ETH-USDC", "HYPE/USDC"]);
    expect(item.textContent).toContain("-4.11%");
    expect(item.getAttribute("aria-current")).toBe(kind === "outcome" ? "page" : null);
    expect(screen.getByRole("button", { name: /ETH-USDC/ }).getAttribute("aria-current")).toBe(
      kind === "perp" ? "page" : null,
    );
    expect(screen.getByRole("button", { name: /HYPE\/USDC/ }).getAttribute("aria-current")).toBe(
      kind === "spot" ? "page" : null,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Price" }));
    expect(item.textContent).toContain("0.12346");
    expect(screen.getByText("0.12346").classList.contains("text-short")).toBe(true);
    fireEvent.click(item);
    expect(mocks.select).toHaveBeenCalledWith({ kind: "outcome", locator: YES_SLUG });
    // ticker 只订 canonical Yes coin（不订对侧 / 其他 slot）。
    const tickerChannels = subscriptions.opened.filter((key) =>
      key.startsWith("activeSpotAssetCtx"),
    );
    expect(tickerChannels).toContain("activeSpotAssetCtx:#420");
    expect(tickerChannels.every((key) => key === "activeSpotAssetCtx:#420")).toBe(true);
  },
);

it("同聚合的 No/其他slot保持 active，standalone同id不串高亮；无目标元数据不造 chip", async () => {
  outcomeActiveStore.setState({ slug: NO_SLUG, intent: "push" });
  const page = render(view("outcome"));
  await waitFor(
    async () => expect((await outcomeChip()).getAttribute("aria-current")).toBe("page"),
    {
      timeout: 5000,
    },
  );
  act(() => outcomeActiveStore.setState({ slug: OTHER_SLOT_SLUG, intent: "push" }));
  expect((await outcomeChip()).getAttribute("aria-current")).toBe("page");
  page.unmount();

  // standalone outcome 42 与 question 42 同号：聚合键不同（standalone:42 ≠ question:42），不串高亮。
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  outcomeMeta = {
    outcomes: [outcomeSpec(7, "Current result"), outcomeSpec(42, "Standalone same id")],
    questions: [{ ...QUESTION_META.questions[0], namedOutcomes: [7], fallbackOutcome: 4200 }],
  };
  outcomeActiveStore.setState({ slug: "standalone-same-id-yes", intent: "push" });
  const standalonePage = render(view("outcome"));
  expect((await outcomeChip()).getAttribute("aria-current")).toBeNull();
  standalonePage.unmount();

  // 无 side slug 的结果（Recurring 且 description 收窄不出 slug）：无可导航目标，不造 chip。
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  outcomeMeta = {
    outcomes: [outcomeSpec(42, "Recurring")],
    questions: [{ ...QUESTION_META.questions[0], namedOutcomes: [42] }],
  };
  render(view("outcome"));
  await waitFor(() => expect(outcomeMetaCalls).toHaveBeenCalled());
  await screen.findByTestId("favorite-bar");
  expect(screen.queryByRole("button", { name: /A complete outcome title/ })).toBeNull();
  expect(outcomeFavoritesStore.getState().keys).toEqual(["question:42"]);
});

it("发布 ticker 更新直接生效；零日变前景，原始负价不clamp，缺价仍可导航", async () => {
  render(view("outcome"));
  await outcomeChip();
  await pushTicker({ markPx: "0.73", midPx: "-0.1", prevDayPx: "0.73" });
  expect(screen.getByText("0.00%").classList.contains("text-foreground")).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Price" }));
  expect(screen.getByText("-0.10000").classList.contains("text-foreground")).toBe(true);
  await pushTicker({ markPx: "0.73", midPx: "0.8", prevDayPx: "0" });
  expect(screen.getByText("0.80000").classList.contains("text-muted-foreground")).toBe(true);
  await pushTicker({ markPx: "0.73", midPx: "Infinity", prevDayPx: "0.7" });
  const item = await outcomeChip();
  expect(item.textContent).toContain("—");
  expect(item.lastElementChild?.classList.contains("text-muted-foreground")).toBe(true);
  fireEvent.click(item);
  expect(mocks.select).toHaveBeenCalledWith({ kind: "outcome", locator: YES_SLUG });
});

it("standalone按独立聚合键显示与高亮，不与同id question互代", async () => {
  outcomeMeta = { outcomes: [outcomeSpec(42, TITLE)], questions: [] };
  outcomeFavoritesStore.setState({ keys: ["standalone:42"] });
  outcomeActiveStore.setState({ slug: "a-complete-outcome-title-yes", intent: "push" });
  render(view("outcome"));
  await waitFor(
    async () => expect((await outcomeChip()).getAttribute("aria-current")).toBe("page"),
    {
      timeout: 5000,
    },
  );
});

it("Outcome 元数据需求按收藏启停，未解析收藏仍保壳", async () => {
  outcomeFavoritesStore.setState({ keys: [] });
  const page = render(view("perp"));
  await screen.findByRole("button", { name: /HYPE\/USDC/ }, { timeout: 5000 });
  // 无 outcome 收藏：不拉 meta、不订 outcome 实时市场数据。
  expect(outcomeMetaCalls).not.toHaveBeenCalled();
  expect(subscriptions.opened).not.toContain("spotAssetCtxs");
  outcomeMeta = { outcomes: [], questions: [] };
  act(() => outcomeFavoritesStore.setState({ keys: ["question:42"] }));
  page.rerender(view("perp"));
  await waitFor(() => expect(outcomeMetaCalls).toHaveBeenCalled());
  expect(subscriptions.opened).toContain("spotAssetCtxs");
  expect(screen.getByTestId("favorite-bar")).toBeDefined();
  expect(screen.queryByRole("button", { name: /A complete outcome title/ })).toBeNull();
});

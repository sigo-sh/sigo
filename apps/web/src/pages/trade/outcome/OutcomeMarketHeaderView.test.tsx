import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, outcomeActiveStore } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { render as renderI18n, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeMarketHeaderView } from "./OutcomeMarketHeaderView";

// Recurring 标题的 dateTime 按 viewer 本地时区渲染；BUCKET_TITLE 按 UTC+8 写，测试固定同一时区
// （CI runner 是 UTC）。必须在 import 求值前生效（outcomeTimestamp 的 Intl formatter 在模块加载时定型）。
const { previousTimeZone } = vi.hoisted(() => {
  const previous = process.env["TZ"];
  process.env["TZ"] = "Asia/Shanghai";
  return { previousTimeZone: previous };
});
afterAll(() => {
  if (previousTimeZone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = previousTimeZone;
});

/**
 * recurring 的 underlying 行情走真 perps hook（`usePerpMarket` / `useAssetCtx`）：市场元数据与 `activeAssetCtx`
 * 帧摆在 fake perps runtime（`perpsSeed`），后续帧经 `perpsRuntime.sdk.push` 推。
 */
let perpsSeed: TestPerpsRuntimeOptions = {};
let perpsRuntime: TestPerpsRuntime | undefined;
const underlyingCtx = (markPx: string) => ({
  dayNtlVlm: "0",
  funding: "0",
  openInterest: "0",
  prevDayPx: "0",
  markPx,
  midPx: "60000",
  oraclePx: "59000",
  premium: null,
});

/**
 * 活跃市场 / header 行情走真 hook：fake `/info` 喂 wire outcome 名单，活跃 slug 选中其中一侧；当前侧与对侧
 * 行情经 WS `activeSpotAssetCtx` 推（Chance / Price / 日变 / 量取当前侧，OI = 两侧 circulatingSupply 均值）。
 */
const spec = (outcome: number, name: string, description = "", extra = {}) => ({
  outcome,
  name,
  description,
  sideSpecs: [{ name: "Yes" }, { name: "No" }],
  ...extra,
});
const question = (name: string, description: string, namedOutcomes: number[]) => ({
  question: 1,
  name,
  description,
  namedOutcomes,
  settledNamedOutcomes: [],
  fallbackOutcome: 1000,
});
/** 非 recurring、结算详情可用（人类可读 description，无逐结果规则）：「BTC price range」名下单结果 Below 100。 */
function humanMeta(quoteToken?: string) {
  return {
    outcomes: [spec(1, "Below 100", "", quoteToken === undefined ? {} : { quoteToken })],
    questions: [question("BTC price range", "The BTC-USDC mark price determines settlement.", [1])],
  };
}
const HUMAN_YES = "btc-price-range-below-100-yes";
const HUMAN_NO = "btc-price-range-below-100-no";
/** Recurring 区间 question（BTC，2026-11-20 08:00 UTC 结算）：三个结果，逐结果规则由协议元数据投影。 */
const BUCKET_META = {
  outcomes: [
    spec(1, "Recurring", "index:0"),
    spec(2, "Recurring", "index:1"),
    spec(3, "Recurring", "index:2"),
  ],
  questions: [
    question(
      "Recurring",
      "class:priceBucket|underlying:BTC|expiry:20261120-0800|priceThresholds:100,200|period:1d",
      [1, 2, 3],
    ),
  ],
};
const BUCKET_TITLE = "BTC price range on Nov 20 at 4:00 PM?";
const BUCKET_YES = "btc-price-range-nov-20-0800-below-100-yes";
const BUCKET_SETTLES_AT = 1_795_161_600_000;

let subscriptions = new FakeSubscriptionClient();
let meta: unknown = humanMeta();

function render(ui: ReactElement) {
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: { outcomeMeta: () => Promise.resolve(meta) },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (node: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => {
          perpsRuntime = createTestPerpsRuntime(perpsSeed);
          return [
            bindRuntime(outcomeRuntimeSlot, runtime),
            bindRuntime(perpsRuntimeSlot, perpsRuntime),
          ];
        }}
      >
        {node}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const view = renderI18n(wrap(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

/** 等活跃市场解析（header 打上 coin）。 */
async function ready(coin: string) {
  await waitFor(() =>
    expect(screen.getByTestId("market-header").getAttribute("data-outcome-coin")).toBe(coin),
  );
}

const tickerCtx = {
  markPx: "0.3",
  midPx: "0.123455",
  prevDayPx: "0.27",
  dayNtlVlm: "61.064",
  dayBaseVlm: "164",
  circulatingSupply: "462",
};

/** 推一侧的 activeSpotAssetCtx 帧（等该侧订阅打开）。 */
async function pushTicker(coin: string, ctx: Record<string, string | null>) {
  await waitFor(() => expect(subscriptions.opened).toContain(`activeSpotAssetCtx:${coin}`));
  await act(async () => {
    subscriptions.push("activeSpotAssetCtx", { coin }, { coin, ctx });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

beforeEach(() => {
  subscriptions = new FakeSubscriptionClient();
  meta = humanMeta();
  outcomeActiveStore.setState({ slug: HUMAN_YES, intent: "push" });
  perpsSeed = {};
  perpsRuntime = undefined;
});
afterEach(() => vi.useRealTimers());

describe("OutcomeMarketHeaderView", () => {
  it("当前 No 侧按 live mark/mid/prevDay/volume 渲染，而非 universe Yes 或两侧合计", async () => {
    outcomeActiveStore.setState({ slug: HUMAN_NO, intent: "push" });
    render(<OutcomeMarketHeaderView />);
    await ready("#11");
    await pushTicker("#11", tickerCtx);
    await pushTicker("#10", { ...tickerCtx, markPx: "0.7", midPx: "0.8", dayNtlVlm: "999" });
    expect(screen.getByTestId("outcome-chance-value").textContent).toBe("30%");
    expect(screen.getByTestId("outcome-price").textContent).toBe("Price (No)0.12346");
    expect(screen.getByTestId("outcome-change-value").textContent).toBe("+0.03000 / +11.11%");
    expect(screen.getByTestId("outcome-volume-value").textContent).toBe("61.06 USDC");
    expect(screen.getByTestId("outcome-open-interest-value").textContent).toBe("$462");
    expect(screen.queryByTestId("outcome-ends-in")).toBeNull();
    expect(screen.queryByTestId("outcome-settles-at")).toBeNull();
    expect(screen.queryByTestId("outcome-recurring")).toBeNull();
    await pushTicker("#11", { ...tickerCtx, markPx: "0.31", prevDayPx: "0.0", midPx: null });
    expect(screen.getByTestId("outcome-chance-value").textContent).toBe("31%");
    expect(screen.getByTestId("outcome-price-value").textContent).toBe("0.31000");
    expect(screen.getByTestId("outcome-change-value").textContent).toBe("--");
  });

  it("缺行情/无效价保持占位，零量与零 OI 有效，USDH 后缀保真", async () => {
    meta = humanMeta("USDH");
    render(<OutcomeMarketHeaderView />);
    await ready("#10");
    for (const id of ["chance", "price", "change", "volume", "open-interest"])
      expect(screen.getByTestId(`outcome-${id}-value`).textContent).toBe("--");
    const invalid = {
      ...tickerCtx,
      markPx: "NaN",
      midPx: "0",
      dayNtlVlm: "0",
      dayBaseVlm: "0",
      circulatingSupply: "0",
    };
    await pushTicker("#10", invalid);
    await pushTicker("#11", invalid);
    expect(screen.getByTestId("outcome-price-value").textContent).toBe("--");
    expect(screen.getByTestId("outcome-chance-value").textContent).toBe("--");
    expect(screen.getByTestId("outcome-volume-value").textContent).toBe("0.00 USDH");
    expect(screen.getByTestId("outcome-open-interest-value").textContent).toBe("$0");
  });

  it("recurring 只插一格 underlying/countdown，并保持 h-11 和字段顺序", async () => {
    meta = BUCKET_META;
    outcomeActiveStore.setState({ slug: BUCKET_YES, intent: "push" });
    render(<OutcomeMarketHeaderView />);
    await ready("#10");
    expect(screen.getByTestId("outcome-recurring").textContent).toContain("BTC Price / Countdown");
    expect(screen.getByTestId("outcome-recurring-value").textContent).toMatch(/^-- \/ /);
    expect(screen.getByTestId("market-header").classList.contains("h-11")).toBe(true);
    const ids = [...screen.getByTestId("market-header").querySelectorAll("[data-testid]")]
      .map((x) => x.getAttribute("data-testid"))
      .filter((x) => x && !x.endsWith("-value"));
    // 多结果 question 额外带当前结果格（outcome-slot），其后 recurring 只插一格、其余字段顺序不变。
    expect(ids.filter((id) => id !== "outcome-slot")).toEqual([
      "outcome-recurring",
      "outcome-chance",
      "outcome-price",
      "outcome-change",
      "outcome-volume",
      "outcome-open-interest",
    ]);
  });

  it("recurring 取 underlying mark 的市场精度并逐秒到零，非法 mark 保持占位", async () => {
    // 只假 Date / interval（倒计时时钟）与 rAF（perps 行情合帧，由测试逐帧推进）；setTimeout 留真，名单的异步加载照常走。
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });
    vi.setSystemTime(BUCKET_SETTLES_AT - 2_000);
    meta = BUCKET_META;
    outcomeActiveStore.setState({ slug: BUCKET_YES, intent: "push" });
    perpsSeed = {
      markets: [{ coin: "BTC", szDecimals: 3, maxLeverage: 50 }],
      assetCtxs: { BTC: underlyingCtx("62345.6") },
    };
    render(<OutcomeMarketHeaderView />);
    await ready("#10");
    await waitFor(() => {
      act(() => vi.advanceTimersToNextFrame());
      expect(screen.getByTestId("outcome-recurring-value").textContent).toBe("62,346 / 2s");
    });
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByTestId("outcome-recurring-value").textContent).toBe("62,346 / 0s");
    act(() => {
      perpsRuntime?.sdk.push(
        "activeAssetCtx",
        { coin: "BTC" },
        { coin: "BTC", ctx: underlyingCtx("Infinity") },
      );
    });
    act(() => vi.advanceTimersToNextFrame());
    expect(screen.getByTestId("outcome-recurring-value").textContent).toBe("-- / 0s");
  });

  it("Details 可由键盘打开具名 dialog，并展示整个 market 的有序规则", async () => {
    const user = userEvent.setup();
    meta = BUCKET_META;
    outcomeActiveStore.setState({ slug: BUCKET_YES, intent: "push" });
    render(<OutcomeMarketHeaderView />);
    await ready("#10");

    await user.tab();
    expect(document.activeElement?.textContent).toBe("Details");
    await user.keyboard("{Enter}");

    const dialog = screen.getByRole("dialog", { name: BUCKET_TITLE });
    expect(dialog).toBeDefined();
    const rules = [
      "Below 100-Yes settles to $1 if the mark price is below 100, and otherwise settles to $0.",
      "100 to 200-Yes settles to $1 if the mark price is at least 100 and less than 200, and otherwise settles to $0.",
      "Above 200-Yes settles to $1 if the mark price is at least 200, and otherwise settles to $0.",
    ];
    for (const rule of rules) expect(screen.getByText(rule)).toBeDefined();
    // 有序：规则按 Below → between → Above 排。
    const text = dialog.textContent ?? "";
    expect(rules.map((rule) => text.indexOf(rule))).toEqual(
      [...rules.map((rule) => text.indexOf(rule))].sort((a, b) => a - b),
    );

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("market 切换后已打开的 Details 立即更新且不残留旧规则", async () => {
    const user = userEvent.setup();
    // 同一份名单里两个市场：Recurring 区间（有规则）与一个结算说明不可用的 standalone。
    meta = {
      outcomes: [...BUCKET_META.outcomes, spec(9, "Unknown market")],
      questions: BUCKET_META.questions,
    };
    outcomeActiveStore.setState({ slug: BUCKET_YES, intent: "push" });
    render(<OutcomeMarketHeaderView />);
    await ready("#10");
    await user.click(screen.getByRole("button", { name: "Details" }));

    act(() => outcomeActiveStore.setState({ slug: "unknown-market-yes", intent: "push" }));
    await ready("#90");

    expect(screen.getByRole("dialog", { name: "Unknown market" })).toBeDefined();
    expect(screen.getByText("Settlement details are unavailable for this market.")).toBeDefined();
    expect(
      screen.queryByText(
        "Below 100-Yes settles to $1 if the mark price is below 100, and otherwise settles to $0.",
      ),
    ).toBeNull();
  });

  it("active Outcome 尚未解析时不显示 Details", () => {
    outcomeActiveStore.setState({ slug: null, intent: "push" });
    render(<OutcomeMarketHeaderView />);

    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
  });
});

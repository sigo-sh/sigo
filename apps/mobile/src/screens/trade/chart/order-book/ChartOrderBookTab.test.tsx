import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ChartOrderBookTab } from "./ChartOrderBookTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 参考 mid（`activeAssetCtx.midPx`，定盘口精度）与中缝最新成交价（一笔 `trades` 帧）。 */
const mocks = { mid: "100.5", lastPx: "100.5" };

// tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）；ui 入口本身会拖进整棵原生依赖
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
}));
vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
  }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { message?: string }) => message ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../OrderBookGroupingSelector", () => ({
  OrderBookGroupingSelector: () => null,
  OrderBookStatePlaceholder: () => null,
}));

const market = new PerpMarket({
  coin: "TEST",
  assetIndex: 0,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

/** HL `l2Book` 帧：levels = [bids, asks]。 */
const BOOK_FRAME = {
  coin: "TEST",
  time: 1,
  levels: [
    [
      { px: "100", sz: "0", n: 1 },
      { px: "99", sz: "5", n: 1 },
      { px: "98", sz: "5", n: 1 },
    ],
    [
      { px: "101", sz: "2", n: 1 },
      { px: "102", sz: "8", n: 1 },
    ],
  ],
};

async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      // ctx / trades / 盘口 feed 按 rAF 合帧：每拍等过一帧。
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

/** 真盘口 / 成交 / ctx hook 跑在 fake perps runtime 上。 */
async function renderTab(): Promise<ReturnType<typeof createRoot>> {
  const runtime = createTestPerpsRuntime({
    assetCtxs: {
      TEST: {
        dayNtlVlm: "1",
        funding: "0",
        openInterest: "1",
        prevDayPx: "100",
        markPx: "100.5",
        midPx: mocks.mid,
        oraclePx: "100.5",
        premium: null,
      },
    },
    frames: [
      {
        method: "trades",
        params: { coin: "TEST" },
        data: [
          { coin: "TEST", side: "B", px: mocks.lastPx, sz: "1", time: 1, hash: "0x1", tid: 1 },
        ],
      },
    ],
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <ChartOrderBookTab market={market} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 盘口走 HL 原生分组源：新 l2 channel 不受理时回落 l2Book（同 SpotOrderBookPanel 测试的推帧顺序）。
  await act(async () =>
    runtime.sdk.failConfirmed("l2", { c: "TEST" }, new Error("Unsupported l2")),
  );
  await act(async () => runtime.sdk.push("l2Book", { coin: "TEST" }, BOOK_FRAME));
  await flush();
  return renderer;
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("ChartOrderBookTab 深度条", () => {
  beforeEach(() => {
    mocks.mid = "100.5";
    mocks.lastPx = "100.5";
  });

  it("中缝最新成交价与盘口整列共用参考精度", async () => {
    mocks.lastPx = "99";
    const renderer = await renderTab();
    const prices = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((node) => node.children.join(""));
    expect(prices).toContain("99.00");
    expect(prices).not.toContain("99.000");
    await act(async () => renderer.unmount());
  });

  it("只读 ask/bid 行均右锚向左增长并保持归一化比例", async () => {
    const renderer = await renderTab();
    expect(
      renderer.container
        .queryAll((element) => element.type === "Text")
        .map((node) => node.children.join("")),
    ).toContain("100.00");
    const cases = [
      ["chart-order-book-depth-bid-100", "0%"],
      ["chart-order-book-depth-bid-99", "50%"],
      ["chart-order-book-depth-bid-98", "100%"],
      ["chart-order-book-depth-ask-101", "20%"],
      ["chart-order-book-depth-ask-102", "100%"],
    ] as const;

    for (const [testID, width] of cases) {
      const bar = getByTestId(renderer.container, testID);
      expect(bar.props.className).toContain("right-0");
      expect(bar.props.className).not.toContain("left-0");
      expect(bar.props.style.width).toBe(width);
    }

    await act(async () => renderer.unmount());
  });
});

import { act, createElement, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";

import { SpotChartRecentTradesTab } from "./SpotChartRecentTradesTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({
  openTrader: vi.fn(),
}));
vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../../platform/navigation/useOpenTrader", () => ({
  useOpenTrader: () => mocks.openTrader,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ActionMenu: ({ children, ...props }: Record<string, unknown>) =>
    createElement("ActionMenu", props, children as ReactNode),
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  SkeletonList: (await import("../../../../ui/testing")).SkeletonListFake,
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  Button: "Text",
}));
/** HL `recentTrades` 原始帧（seed 快照）：side `B` = 买方主动，users = [买方, 卖方]。 */
const RAW_TRADES = [
  {
    coin: "@107",
    px: "9",
    sz: "0.5",
    side: "B",
    hash: "0xabc",
    time: 1_788_400_000_000,
    tid: 1,
    users: [
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222",
    ],
  },
  {
    coin: "@107",
    px: "11",
    sz: "1",
    side: "A",
    hash: "0xdef",
    time: 1_788_400_000_001,
    tid: 2,
    users: [
      "0x3333333333333333333333333333333333333333",
      "0x4444444444444444444444444444444444444444",
    ],
  },
];
const i18n = setupI18n({ locale: "en", messages: { en: {} } });
function market(name: string) {
  return new SpotMarket({
    name,
    tokenIdx: 150,
    assetIndex: 107,
    wsCoin: "@107",
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7",
    isCanonical: false,
    isStrict: false,
  });
}
/**
 * 真 `useSpotRecentTrades` / `useSpotOrderBookPriceFormatterState` 跑在 fake runtime 上：
 * `mid` = 当前市场 ctx 的 midPx（reference 价，缺省 = ctx 未到），`recentTrades` = HTTP seed 读口。
 */
async function paint(
  renderer: ReturnType<typeof createRoot>,
  name: string,
  options: {
    readonly mid?: string;
    readonly recentTrades?: () => unknown;
  } = {},
) {
  const spot = createTestSpotRuntime({
    ...(options.mid === undefined
      ? {}
      : {
          assetCtxs: [
            {
              coin: "@107",
              markPx: options.mid,
              midPx: options.mid,
              prevDayPx: options.mid,
              dayNtlVlm: "0",
              circulatingSupply: "0",
            },
          ],
        }),
    info: { recentTrades: options.recentTrades ?? (() => RAW_TRADES) },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, spot),
          ]}
        >
          <I18nProvider i18n={i18n}>
            <SpotChartRecentTradesTab market={market(name)} />
          </I18nProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // seed 快照与 ctx 首帧都是异步到达。
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

function getByTestId(container: TestInstance, testID: string) {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}
describe("SpotChartRecentTradesTab", () => {
  beforeEach(() => {
    mocks.openTrader.mockClear();
  });
  // 真成交 feed 最新在前：tid 2（px 11，晚 1ms）排第一行。
  it.each([
    ["PURR", "4.5678", ["11.0000", "9.0000"]],
    ["HYPE", "38.125", ["11.000", "9.000"]],
  ] as const)("%s 成交列按当前 reference 补零，不按逐值量级定精度", async (name, mid, expected) => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await paint(renderer, name, { mid });
    const rows = renderer.container.queryAll((element) => element.type === "ActionMenu");
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) => row.queryAll((element) => element.type === "Text")[0]?.props.children),
    ).toEqual(expected);
    expect(rows[0]?.props.accessibilityLabel).toContain(expected[0]);
    await act(async () => renderer.unmount());
  });
  it("spot 成交行同样按买方 / 卖方 / Explorer 出菜单，选人进交易员页", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await paint(renderer, "HYPE", { mid: "38.125" });

    const row = getByTestId(renderer.container, "recent-trade-row-1788400000000-@107-1");
    expect(row.props.actions.map((action: { key: string }) => action.key)).toEqual([
      "buyer",
      "seller",
      "explorer",
    ]);
    expect(row.props.actions[0]?.label).toBe("Buyer 0x1111…1111");
    expect(row.props.actions[1]?.label).toBe("Seller 0x2222…2222");

    act(() => row.props.onAction("buyer"));
    expect(mocks.openTrader).toHaveBeenLastCalledWith({
      address: "0x1111111111111111111111111111111111111111",
    });
    act(() => row.props.onAction("seller"));
    expect(mocks.openTrader).toHaveBeenLastCalledWith({
      address: "0x2222222222222222222222222222222222222222",
    });
    await act(async () => renderer.unmount());
  });
  it("reference 未到保留 loading，真正 failed 与 empty 原样显示", async () => {
    // 成交已到、reference（ctx mid）未到：保留 loading。
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await paint(renderer, "HYPE");
    getByTestId(renderer.container, "recent-trades-loading");
    expect(renderer.container.queryAll((element) => element.type === "ActionMenu")).toHaveLength(0);
    await act(async () => renderer.unmount());

    // seed 读失败且无 WS 帧 ⇒ failed；Retry 重拉 seed。
    const failing = vi.fn(() => Promise.reject(new Error("recentTrades down")));
    const failed = createRoot({ textComponentTypes: ["Text"] });
    await paint(failed, "HYPE", { recentTrades: failing });
    getByTestId(failed.container, "recent-trades-failed");
    expect(failing).toHaveBeenCalledTimes(1);
    await act(async () => {
      getByTestId(failed.container, "recent-trades-failed-retry").props.onPress();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(failing).toHaveBeenCalledTimes(2);
    await act(async () => failed.unmount());

    // seed 读成功但零成交 ⇒ empty。
    const empty = createRoot({ textComponentTypes: ["Text"] });
    await paint(empty, "HYPE", { recentTrades: () => [] });
    getByTestId(empty.container, "recent-trades-empty");
    expect(
      empty.container.queryAll((element) => element.props.testID === "recent-trades-loading"),
    ).toHaveLength(0);
    await act(async () => empty.unmount());
  });
});

import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { expect, it, vi } from "vitest";

import { createInfoClient, NetworkConfig } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import { SpotRuntimeProvider } from "@sigla/spot";
import { SpotMarket } from "@sigla/spot/testing";

import { ScreenDemandContext } from "../../../../platform/navigation/screenDemandContext";
import { nativeSheetFake } from "../../../../ui/testing";
import { SpotOrderBookPanel } from "./SpotOrderBookPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 下单卡基线高实测值（SIGLA-591）：盘口档数由它推导，测试里直接给定省掉 onLayout。 */
const COLUMN_BUDGET = 503.3;
const sheetRendered = vi.hoisted(() => vi.fn());
const panelRendered = vi.hoisted(() => vi.fn());
// 盘口预填闸只读同一份票据快照；引用须稳定（useSyncExternalStore）。
const ticketSnapshot = { fields: { bookPrefillDisabled: false } };
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 盘口面板消费 Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Icon" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "green", foreground: "white" }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  Spinner: "Spinner",
  ...(await vi.importActual("../../../../ui/primitives/chip/Chip")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  SheetHeader: () => null,
  ChoiceSheet: (await import("../../../../ui/testing")).ChoiceSheetFake,
}));
vi.mock("../../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () => ({
    dispatch: vi.fn(),
    display: {
      getSnapshot: () => ticketSnapshot,
      subscribe: () => () => undefined,
    },
  }),
}));
vi.mock("./OrderBookPanel", () => ({
  OrderBookPanel: ({ book }: { book: { status: string; grouping: ReactNode } }) => {
    panelRendered(book);
    return book.grouping;
  },
}));
vi.mock("../../OrderBookGroupingSelector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../OrderBookGroupingSelector")>();
  return {
    ...actual,
    OrderBookGroupingSheet: (props: Parameters<typeof actual.OrderBookGroupingSheet>[0]) => {
      sheetRendered(props.state);
      return createElement(actual.OrderBookGroupingSheet, props);
    },
  };
});
function linguiMock() {
  const translate = (message: string | { message?: string; id?: string }) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    Trans: ({ children }: { children?: ReactNode }) => children ?? null,
    useLingui: () => ({ i18n: { _: translate }, _: translate, t: translate }),
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("@lingui/react/macro", linguiMock);

const market = new SpotMarket({
  name: "HYPE",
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
function frame(px: string, size: string) {
  return { coin: "@107", time: 1, levels: [[{ px, sz: size, n: 1 }], [{ px, sz: "3", n: 1 }]] };
}

it("未分组降级显示实际full步长，并禁用分组触发器", async () => {
  const sdk = new FakeSubscriptionClient();
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  try {
    await act(async () =>
      renderer.render(
        <SpotRuntimeProvider deps={deps}>
          <SpotOrderBookPanel market={market} availableHeight={COLUMN_BUDGET} />
        </SpotRuntimeProvider>,
      ),
    );
    await act(async () =>
      sdk.push(
        "activeSpotAssetCtx",
        { coin: "@107" },
        {
          coin: "@107",
          ctx: {
            coin: "@107",
            midPx: "38.125",
            markPx: "38.12",
            prevDayPx: "38",
            dayNtlVlm: "0",
            circulatingSupply: "0",
          },
        },
      ),
    );
    await act(async () => sdk.pushRaw("l2", { s: frame("38.12", "2") }));
    await act(async () => sdk.failConfirmed("l2", { c: "@107" }, new Error("Unsupported l2")));
    await act(async () => sdk.push("l2Book", { coin: "@107" }, frame("38.12", "2")));
    const trigger = renderer.container.queryAll(
      (entry) => entry.type === "Pressable" && entry.props.testID === "order-book-grouping-trigger",
    )[0];
    expect(trigger?.props.disabled).toBe(true);
    expect(trigger?.props.accessibilityState).toEqual({ selected: false, disabled: true });
    expect(trigger?.props.accessibilityValue).toEqual({ text: "0.001" });
    expect(
      trigger
        ?.queryAll((entry) => entry.type === "Text")
        .some((entry) => entry.children.includes("0.001")),
    ).toBe(true);
  } finally {
    await act(async () => renderer.unmount());
  }
});

it("真实现货分组 sheet 忽略同分组 L2 更新，选择新分组仍刷新状态和选项", async () => {
  const sdk = new FakeSubscriptionClient();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(frame("38.12", "2"))),
  );
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const render = () =>
    renderer.render(
      <SpotRuntimeProvider deps={deps}>
        <SpotOrderBookPanel market={market} availableHeight={COLUMN_BUDGET} />
      </SpotRuntimeProvider>,
    );
  const byId = (testID: string) => {
    const node = renderer.container.queryAll(
      (entry) => entry.type === "Pressable" && entry.props.testID === testID,
    )[0];
    if (!node) throw new Error(`Missing ${testID}`);
    return node;
  };
  try {
    await act(async () => render());
    await act(async () =>
      sdk.push(
        "activeSpotAssetCtx",
        { coin: "@107" },
        {
          coin: "@107",
          ctx: {
            coin: "@107",
            midPx: "38.125",
            markPx: "38.12",
            prevDayPx: "38",
            dayNtlVlm: "0",
            circulatingSupply: "0",
          },
        },
      ),
    );
    await act(async () => sdk.pushRaw("l2", { s: frame("38.12", "2") }));
    // 档位 sheet 归 grouping 入口自持（ADR-0233）：点入口即在本树里呈现 body；逐步推进原生替身，
    // 好在「已请求关闭、关闭动画未完」那一刻读到勾选状态。
    nativeSheetFake.autoSettle = false;
    const native = nativeSheetFake.sheet("order-book-grouping-native-sheet");
    await act(async () => byId("order-book-grouping-trigger").props.onPress());
    await act(async () => native.completePresent());
    expect(sheetRendered).toHaveBeenCalled();
    sheetRendered.mockClear();
    await act(async () => {
      sdk.pushRaw("l2", { s: frame("38.12", "9") });
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(sheetRendered).not.toHaveBeenCalled();
    await act(async () => {
      sdk.pushRaw("l2", { s: frame("380.12", "9") });
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(sheetRendered.mock.calls.at(-1)?.[0].options[0]).toMatchObject({
      id: "sig:5:m:1",
      label: "0.01",
    });
    sheetRendered.mockClear();
    await act(async () => byId("order-book-grouping-option-sig-4").props.onPress());
    expect(sheetRendered).toHaveBeenCalled();
    // 新档勾选先 commit（切档在途仍画列表），再起退场——不等新档快照。
    expect(sheetRendered.mock.calls.at(-1)?.[0]).toMatchObject({
      status: "present",
      selectedOptionId: "sig:4",
      pendingOptionId: "sig:4",
    });
    expect(byId("order-book-grouping-option-sig-4").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(native.dismissCalls).toBe(1);
    await act(async () => {
      sdk.pushRaw("l2", { s: frame("380.1", "9") });
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(sheetRendered.mock.calls.at(-1)?.[0]).toMatchObject({
      status: "present",
      selectedOptionId: "sig:4",
    });
  } finally {
    await act(async () => renderer.unmount());
    nativeSheetFake.reset();
    vi.unstubAllGlobals();
  }
});

it("sheet 保留参考价；真正退订后等新 mid 再开放缓存盘口", async () => {
  const sdk = new FakeSubscriptionClient();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(frame("38.12", "2"))),
  );
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const render = (demand: { display: boolean; data: boolean }) =>
    renderer.render(
      <SpotRuntimeProvider deps={deps}>
        <ScreenDemandContext value={demand}>
          <SpotOrderBookPanel market={market} availableHeight={COLUMN_BUDGET} />
        </ScreenDemandContext>
      </SpotRuntimeProvider>,
    );
  const onScreen = { display: true, data: true };

  try {
    await act(async () => render(onScreen));
    await act(async () =>
      sdk.push(
        "activeSpotAssetCtx",
        { coin: "@107" },
        {
          coin: "@107",
          ctx: {
            coin: "@107",
            midPx: "38.125",
            markPx: "38.12",
            prevDayPx: "38",
            dayNtlVlm: "0",
            circulatingSupply: "0",
          },
        },
      ),
    );
    await act(async () => sdk.pushRaw("l2", { s: frame("38.12", "2") }));
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(panelRendered.mock.calls.at(-1)?.[0].status).toBe("ready");

    panelRendered.mockClear();
    // 被 sheet 盖住：只停发布，订阅不撤。
    await act(async () => render({ display: false, data: true }));
    expect(panelRendered.mock.calls.at(-1)?.[0].status).toBe("ready");
    // 离开交易页：盘口快照留着，但参考价释放。
    await act(async () => render({ display: false, data: false }));
    // 回到交易页。
    await act(async () => render(onScreen));

    expect(panelRendered.mock.calls.at(-1)?.[0].status).toBe("unready");
    await act(async () =>
      sdk.push(
        "activeSpotAssetCtx",
        { coin: "@107" },
        {
          coin: "@107",
          ctx: {
            coin: "@107",
            midPx: "38.125",
            markPx: "38.12",
            prevDayPx: "38",
            dayNtlVlm: "0",
            circulatingSupply: "0",
          },
        },
      ),
    );
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(panelRendered.mock.calls.at(-1)?.[0].status).toBe("ready");
  } finally {
    await act(async () => renderer.unmount());
    nativeSheetFake.reset();
    vi.unstubAllGlobals();
  }
});

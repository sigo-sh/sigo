// Chase Close 接线闸（SIGLA-494）——只证明「壳把共享裁决接对了」：
// 模式可选、行情 / 边界输入 / 现货计数原样交给平仓票 `usePositionCloseAction` 的 chase 模式。
// 平仓票是真件（fake perps runtime 推 bbo 帧）；只把「交给 ChaseRunner」那一步换成
// `PerpsOrderSubmissionStubContext`，从它拿到票据产出的 Chase 命令。
// 金融规则本身（方向 / 边界折算 / 会话守卫 / reduce-only）在内核平仓票有各自的单测，这里不复制。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  makePosition,
  PerpMarket,
  PerpsOrderSubmissionStubContext,
  type PerpsOrderSubmissionStub,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import type { SpotMarket } from "@sigla/spot";
import { SpotChaseRunnerContext } from "@sigla/spot/testing";
import type { ChaseRunner } from "@sigla/trading-kernel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

// 1 ETH 多仓 ⇒ 平仓方向 sell（规则归 entity）。
const position = makePosition({
  coin: "ETH",
  signedSize: "1",
  entryPrice: "2300",
  leverage: 10,
  marginMode: "cross",
});

const mocks = vi.hoisted(() => ({
  startChase: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
const lingui = (descriptor: string | { id: string; message?: string }) =>
  typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({
    _: lingui,
    i18n: { _: lingui },
  }),
}));
vi.mock("../../../../platform/format/usd", () => ({
  formatSignedUsd: () => "$0.00",
  pnlTone: () => undefined,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    mutedForeground: "#888",
    text3: "#666",
    primary: "#0f0",
    short: "#f00",
  }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  SheetHeader: "SheetHeader",
  Button: ({ children, onPress }: { children: ReactNode; onPress: () => void }) =>
    createElement("Button", { testID: "close-submit", onPress }, children),
  PercentSlider: () => null,
  Field: (props: Record<string, unknown>) => createElement("Field", props),
  Input: "TextInput",
  Toggle: ({ testID, on }: { testID: string; on: boolean }) =>
    createElement("View", { testID, accessibilityState: { checked: on } }),
}));
// 呈现时序归 presenter 自己的单测；这里只要它按 account 的处置答复「关不关面」（ADR-0204）。
vi.mock("../../useWriteReceiptPresenter", async () => {
  const { writeReceiptDisposition } =
    await vi.importActual<typeof import("@sigla/account/shell")>("@sigla/account/shell");
  return {
    useWriteReceiptPresenter: () => ({
      notice: null,
      clear: () => undefined,
      present: (receipt: { readonly status: Parameters<typeof writeReceiptDisposition>[0] }) =>
        writeReceiptDisposition(receipt.status),
      presentBlocked: () => false,
      verifyDismissed: false,
      dismissVerify: () => undefined,
    }),
  };
});

const { CloseSheet } = await import("./CloseSheet");

function findAll(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

/**
 * 现货 Chase runner 替身：`active` 个活跃会话（+1 个已结束，不计数），经 context 喂真
 * `useReadSpotChaseActiveCount`。快照引用须稳定（同真 runner）：`useSyncExternalStore` 每次拿到新数组会判为变化而无限重渲。
 */
function spotRunnerWith(active: number): ChaseRunner<SpotMarket> {
  const sessions = [
    ...Array.from({ length: active }, () => ({ status: "active" })),
    { status: "stopped" },
  ];
  return {
    sessionsSnapshot: () => sessions,
    subscribe: () => () => undefined,
  } as unknown as ChaseRunner<SpotMarket>;
}

/** 永续侧：bbo 帧（bid 2400 / ask 2401）由 fake runtime 在订阅建立后推到。 */
function createRuntime() {
  return createTestPerpsRuntime({
    markets: [{ coin: "ETH", szDecimals: 4, maxLeverage: 25 }],
    frames: [
      {
        method: "bbo",
        params: { coin: "ETH" },
        data: {
          coin: "ETH",
          time: 1,
          bbo: [
            { px: "2400", sz: "5", n: 1 },
            { px: "2401", sz: "5", n: 1 },
          ],
        },
      },
    ],
  });
}

// 回执随便给一张受理：本文件只看命令，呈现时序归 presenter 自己的单测。
const stub: PerpsOrderSubmissionStub = {
  submit: () => Promise.reject(new Error("CloseSheet.chase: 本文件不走普通平仓单")),
  startChase: (vars: Parameters<NonNullable<PerpsOrderSubmissionStub["startChase"]>>[0]) => {
    mocks.startChase(vars);
    return Promise.resolve({
      status: "accepted",
      tone: "success",
      code: "chase.placed",
      params: {},
    });
  },
} as unknown as PerpsOrderSubmissionStub;

async function renderSheet(spotActive = 3) {
  const runtime = createRuntime();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <TestAccountProvider>
            <TradingWriteIntentAdapterProvider
              gateKind="Ready"
              guard={() => true}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <PerpsOrderSubmissionStubContext.Provider value={stub}>
                <SpotChaseRunnerContext.Provider value={spotRunnerWith(spotActive)}>
                  <CloseSheet
                    position={position}
                    market={market}
                    markPrice="2400"
                    mid="2400"
                    onClose={() => undefined}
                  />
                </SpotChaseRunnerContext.Provider>
              </PerpsOrderSubmissionStubContext.Provider>
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // bbo 订阅在微任务里建立、首帧随后推到，再等一帧合帧落盘。
  await act(async () => undefined);
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  return renderer;
}

async function submit(container: TestInstance) {
  await act(async () => {
    (findAll(container, "close-submit")[0]?.props as { onPress: () => void }).onPress();
  });
}

/** 打开类型下拉并选中某个模式（下拉项是 Pressable，无 testID，按标签文本定位）。 */
function selectMode(container: TestInstance, label: string) {
  const trigger = container.queryAll(
    (element) => element.type === "Pressable" && element.props.testID === "close-mode-trigger",
  )[0];
  act(() => {
    (trigger?.props as { onPress: () => void }).onPress();
  });
  const option = container
    .queryAll((element) => element.type === "Pressable")
    .find((element) =>
      element
        .queryAll((child) => child.type === "Text")
        .some((text) => text.children.join("") === label),
    );
  act(() => {
    (option?.props as { onPress: () => void }).onPress();
  });
}

beforeEach(() => {
  mocks.startChase.mockReset();
});

describe("CloseSheet Chase 模式", () => {
  it("默认市价，不出 Chase 专属区块", async () => {
    const { container } = await renderSheet();
    expect(findAll(container, "chase-close-price")).toHaveLength(0);
    expect(findAll(container, "chase-close-distance-toggle")).toHaveLength(0);
  });

  it("切到 Chase 后出实时追价价、距离开关与常驻风险披露", async () => {
    const { container } = await renderSheet();
    selectMode(container, "Chase");
    expect(findAll(container, "chase-close-price")).toHaveLength(1);
    expect(findAll(container, "chase-close-distance-toggle")).toHaveLength(1);
    expect(findAll(container, "chase-close-lifecycle-note")).toHaveLength(1);
  });

  it("提交走平仓票的 chase 模式，方向 / 数量 / reduce-only 由内核裁决", async () => {
    const { container } = await renderSheet();
    selectMode(container, "Chase");
    // 行情原样交给票，方向（多仓 ⇒ sell 侧）不是壳自己在 UI 里挑的：首腿 maker 价由内核按这份 bbo
    // 折算（ask 2401 往内收一个 5 位有效数字 tick），壳只格式化。
    const priceText = findAll(container, "chase-close-price")[0];
    expect(priceText?.children.join("")).toBe("2,400.9");
    await submit(container);
    // 边界默认关（距离开关未开）⇒ 无上限价；数量 = 整仓、reduce-only 由票裁决。
    expect(mocks.startChase).toHaveBeenCalledTimes(1);
    expect(mocks.startChase.mock.calls[0]?.[0]).toMatchObject({
      kind: "chase",
      market,
      side: "sell",
      size: "1",
      reduceOnly: true,
      boundaryPrice: null,
    });
  });

  it("现货计数与下单票同源：现货已占满全局五单上限时，票挡下 Chase 平仓", async () => {
    // 壳只转交 @sigla/spot 的 reader（真 `useReadSpotChaseActiveCount`），不自己数：
    // 3 个现货会话时上一例放行，5 个时（永续 0 个）合计触顶。
    const { container } = await renderSheet(5);
    selectMode(container, "Chase");
    await submit(container);
    expect(mocks.startChase).not.toHaveBeenCalled();
  });
});

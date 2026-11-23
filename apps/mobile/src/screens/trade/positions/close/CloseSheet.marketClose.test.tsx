// 市价平仓只读 review 的接线闸（SIGLA-527）——只证壳把这一层接对了：
// ① composer 永远保留，点最终 CTA 只是打开 review，绝不产生写入；
// ② review 的确认与「跳过 review」直接提交，跑的是**同一张平仓票的同一个 action**；
// ③ review 里的「不再提示」写共享 `skipMarketCloseConfirm`（反应式回弹），当前这次仍停在 review；
// ④ 门没开时不摆确认页，直接 run() 去开门 UI；
// ⑤ 被拒回 composer、被接受直接关 sheet；
// ⑥ Limit / Chase 两条臂不长出这一层。
//
// 平仓的金融规则（lot 对齐 / reduceOnly / 8% 保护带）在内核有各自单测，这里不复制。
//
// 平仓票与成品写动作是真件（fake perps runtime + 测试会话）；只把「交给 OrderSubmitter」那一步换成
// `PerpsOrderSubmissionStubContext`：从它拿到票据产出的命令、回喂回执。门态由 `TradingWriteIntentAdapterProvider` 摆。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  makePosition,
  PerpMarket,
  PerpsOrderSubmissionStubContext,
  type PerpsOrderReceipt,
  type PerpsOrderSubmissionStub,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { setSkipMarketCloseConfirm } from "@sigla/trade-settings";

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
  /** 下单写口替身：收到的就是票据产出的命令 vars，返回值即回执。 */
  submit: vi.fn(),
  /** 写意图门态（真成品动作按它折叠 `reason`）；`Ready` = 门开着。 */
  gateKind: "Ready" as TradingGateKind,
  /** 门 UI 入口：门没开时 run() 走它去开门 UI。 */
  guard: vi.fn(() => true),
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
    foreground: "#fff",
    mutedForeground: "#888",
    text3: "#666",
    primary: "#0f0",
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
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../../ui/foundation/radius")),
  SheetHeader: "SheetHeader",
  Button: (props: Record<string, unknown>) => createElement("Button", props),
  PercentSlider: () => null,
  Row: (props: Record<string, unknown>) => createElement("Row", props),
  Field: (props: Record<string, unknown>) => createElement("Field", props),
  Input: "TextInput",
  Toggle: (props: Record<string, unknown>) =>
    createElement("Toggle", { ...props, accessibilityState: { checked: props.on } }),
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

function byTestID(container: TestInstance, testID: string): TestInstance {
  const match = findAll(container, testID)[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

const onClose = vi.fn();

const stub: PerpsOrderSubmissionStub = {
  submit: (vars) => mocks.submit(vars) as Promise<PerpsOrderReceipt>,
};

const REJECTED = { status: "rejected", tone: "error", code: "error", params: {} };
const ACCEPTED = { status: "accepted", tone: "success", code: "close.filled", params: {} };

async function renderSheet() {
  const runtime = createTestPerpsRuntime({
    markets: [{ coin: "ETH", szDecimals: 4, maxLeverage: 25 }],
  });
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
              gateKind={mocks.gateKind}
              guard={mocks.guard}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <PerpsOrderSubmissionStubContext.Provider value={stub}>
                <CloseSheet
                  position={position}
                  market={market}
                  markPrice="2400"
                  mid="2400"
                  onClose={onClose}
                />
              </PerpsOrderSubmissionStubContext.Provider>
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer;
}

/** 按下即冲掉 run() 的异步链（门 / 就绪租约 / 提交 / 回执呈现）。 */
async function press(element: TestInstance) {
  await act(async () => {
    (element.props as { onPress: () => void }).onPress();
  });
}

/** 打开类型下拉并选中某个模式（下拉项是 Pressable，无 testID，按标签文本定位）。 */
async function selectMode(container: TestInstance, label: string) {
  await press(byTestID(container, "close-mode-trigger"));
  const option = container
    .queryAll((element) => element.type === "Pressable")
    .find((element) =>
      element
        .queryAll((child) => child.type === "Text")
        .some((text) => text.children.join("") === label),
    );
  if (option === undefined) throw new Error(`Missing close mode: ${label}`);
  await press(option);
}

beforeEach(() => {
  mocks.gateKind = "Ready";
  mocks.guard.mockReset();
  mocks.guard.mockReturnValue(true);
  mocks.submit.mockReset();
  mocks.submit.mockResolvedValue(REJECTED);
  onClose.mockReset();
  setSkipMarketCloseConfirm(false);
});

describe("CloseSheet 市价平仓 review", () => {
  it("默认不在 review 上：composer 在场，最终 CTA 也在场", async () => {
    const { container } = await renderSheet();
    expect(findAll(container, "market-close-review")).toHaveLength(0);
    expect(findAll(container, "close-mode-trigger")).toHaveLength(1);
    expect(findAll(container, "market-close-cta")).toHaveLength(1);
  });

  it("skip=false：点最终 CTA 只打开只读 review，一次写入都不产生", async () => {
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));

    expect(mocks.submit).not.toHaveBeenCalled();
    const review = findAll(container, "market-close-review");
    expect(review).toHaveLength(1);
    // review 期可编辑区整段离场——「偏好只跳过 review，不跳过 composer」的另一半：这里没有输入口。
    expect(findAll(container, "close-mode-trigger")).toHaveLength(0);
    // 只读摘要说清将要发生什么：数量 / 市价 / 恒 reduce-only。
    expect(byTestID(container, "market-close-review-size").props.value).toBe("1.0000 ETH");
    expect(byTestID(container, "market-close-review-price").props.value).toBe("Market");
    expect(byTestID(container, "market-close-review-reduce-only").props.value).toBe("Yes");
  });

  it("review 的确认跑的是同一个成品写动作，票的市价参考价取本壳 mark", async () => {
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));
    await press(byTestID(container, "market-close-review-confirm"));

    expect(mocks.submit).toHaveBeenCalledOnce();
    // 票的市价参考价取本壳 mark：命令里的 mid 就是传进来的 2400，整仓 reduce-only 卖出。
    expect(mocks.submit.mock.calls[0]?.[0]).toMatchObject({
      kind: "market",
      market,
      side: "sell",
      size: "1",
      mid: "2400",
      reduceOnly: true,
    });
  });

  it("Back 回 composer：写入没发生，已 compose 的输入原样还在", async () => {
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));
    await press(byTestID(container, "market-close-review-back"));

    expect(mocks.submit).not.toHaveBeenCalled();
    expect(findAll(container, "market-close-review")).toHaveLength(0);
    expect(findAll(container, "close-mode-trigger")).toHaveLength(1);
    expect(findAll(container, "market-close-cta")).toHaveLength(1);
  });

  it("review 里勾「不再提示」立刻写共享偏好，当前这次仍停在 review 等用户确认", async () => {
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));

    const toggle = byTestID(container, "market-close-dont-show-again-toggle");
    expect(toggle.props.accessibilityState).toEqual({ checked: false });
    act(() => {
      (toggle.props as { onChange: (next: boolean) => void }).onChange(true);
    });

    // 反应式读回：写的是共享 store，不是本地副本。
    expect(
      byTestID(container, "market-close-dont-show-again-toggle").props.accessibilityState,
    ).toEqual({ checked: true });
    // 本次不被顺手提交，也不被顺手关掉。
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(findAll(container, "market-close-review")).toHaveLength(1);
  });

  it("skip=true：跳过 review 直接提交，命令与走 review 那次完全相同", async () => {
    setSkipMarketCloseConfirm(true);
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));

    expect(findAll(container, "market-close-review")).toHaveLength(0);
    expect(mocks.submit).toHaveBeenCalledOnce();
    // 票的市价参考价取本壳 mark：命令里的 mid 就是传进来的 2400，整仓 reduce-only 卖出。
    expect(mocks.submit.mock.calls[0]?.[0]).toMatchObject({
      kind: "market",
      market,
      side: "sell",
      size: "1",
      mid: "2400",
      reduceOnly: true,
    });
  });

  it("门没开时不摆确认页：直接跑 run() 去开门 UI（门开了才谈得上确认这一笔）", async () => {
    // 未连接 / 待授权：成品动作**不** disabled（点击要能打开门 UI），但此刻确认毫无意义。
    mocks.gateKind = "NotReady";
    mocks.guard.mockReturnValue(false);
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));

    expect(findAll(container, "market-close-review")).toHaveLength(0);
    // run() 被直接跑了：门 UI 入口（guard）被叫起，而这一笔没被提交。
    expect(mocks.guard).toHaveBeenCalledOnce();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("提交被拒回 composer；被接受则直接关 sheet，不先闪一帧可编辑区", async () => {
    const { container } = await renderSheet();
    await press(byTestID(container, "market-close-cta"));
    mocks.submit.mockResolvedValue(REJECTED);
    await act(async () => {
      (
        byTestID(container, "market-close-review-confirm").props as { onPress: () => void }
      ).onPress();
    });
    expect(findAll(container, "market-close-review")).toHaveLength(0);
    expect(findAll(container, "close-mode-trigger")).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();

    await press(byTestID(container, "market-close-cta"));
    mocks.submit.mockResolvedValue(ACCEPTED);
    await act(async () => {
      (
        byTestID(container, "market-close-review-confirm").props as { onPress: () => void }
      ).onPress();
    });
    expect(onClose).toHaveBeenCalledOnce();
    // 关 sheet 由容器播动画完成，本组件不在中途把 composer 放回来。
    expect(findAll(container, "market-close-review")).toHaveLength(1);
  });

  it("Limit / Chase 不长出这一层（各自的确认语义不受本票改动影响）", async () => {
    const { container } = await renderSheet();

    await selectMode(container, "Limit");
    expect(findAll(container, "market-close-cta")).toHaveLength(0);
    expect(findAll(container, "market-close-review")).toHaveLength(0);

    await selectMode(container, "Chase");
    expect(findAll(container, "market-close-review")).toHaveLength(0);
  });
});

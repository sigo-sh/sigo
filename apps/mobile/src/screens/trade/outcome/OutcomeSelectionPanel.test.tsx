import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot, type ActiveOutcomeMarket, type OutcomeQuestion } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { nativeSheetFake } from "../../../ui/testing";
import { OutcomeSelectionPanel } from "./OutcomeSelectionPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ select: vi.fn() }));
const SLOT_SHEET = "outcome-slot-choice-native-sheet";

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: () => undefined,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ select: mocks.select, open: vi.fn() }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ChoiceSheet: "ChoiceSheet",
  DropButton: "DropButton",
  Row: "Row",
}));
vi.mock("../../../ui/foundation/radius", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  capsuleShape: () => ({}),
}));

function slot(outcomeId: number, name: string): OutcomeQuestion["slots"][number] {
  const yes = outcomeId * 10;
  return {
    outcomeId,
    name,
    yesCoin: `#${yes}`,
    yesChance: new BigNumber("0.6"),
    noChance: new BigNumber("0.4"),
    volume24h: new BigNumber(0),
    noVolume24h: new BigNumber(0),
    quoteToken: "USDC",
    sides: [
      { binarySide: 0, side: "yes", token: yes, label: "Yes" },
      { binarySide: 1, side: "no", token: yes + 1, label: "No" },
    ],
    sideSlugs: [`q-${name}-yes`, `q-${name}-no`],
  };
}

const question: OutcomeQuestion = {
  identity: { kind: "question", questionId: 1 },
  questionId: 1,
  fallbackOutcomeId: 99,
  name: "Who wins?",
  category: "sports",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: { kind: "unavailable", title: "Who wins?" },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#100",
  slots: [slot(10, "sf"), slot(11, "ari")],
};

function activeMarket(side: "yes" | "no", slotIndex = 0): ActiveOutcomeMarket {
  const active = question.slots[slotIndex]!;
  const sideMeta = active.sides!.find((candidate) => candidate.side === side)!;
  return {
    browseMarket: question,
    slot: active,
    side,
    sideLabel: sideMeta.label,
    chance: new BigNumber("0.6"),
    coin: `#${sideMeta.token}`,
    slug: active.sideSlugs![sideMeta.binarySide]!,
    outcomeMarket: { coinFor: (s: "yes" | "no") => (s === "yes" ? "#100" : "#101") },
  } as unknown as ActiveOutcomeMarket;
}

function byTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** 行情（24h 量 / OI）走真 hook + fake runtime：本测不推 activeAssetCtx 帧，两格停在「—」。 */
async function renderPanel(market: ActiveOutcomeMarket) {
  const runtime = createTestOutcomeRuntime();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
          <OutcomeSelectionPanel market={market} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return renderer;
}

describe("OutcomeSelectionPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeSheetFake.reset();
  });

  it("切到 No 侧 = 选当前结果的 No slug，选中态与 ¢ 价跟随侧", async () => {
    const renderer = await renderPanel(activeMarket("yes"));

    expect(byTestId(renderer.container, "outcome-side-yes").props.accessibilityState).toEqual({
      checked: true,
    });
    expect(byTestId(renderer.container, "outcome-side-no").props.accessibilityLabel).toBe("No 40¢");
    await act(async () => byTestId(renderer.container, "outcome-side-no").props.onPress());
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith({
      kind: "outcome",
      locator: "q-sf-no",
    });
    await act(async () => renderer.unmount());
  });

  it("多结果问题：结果选择保留当前侧，选中即关，原生关闭完成后才切结果", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderPanel(activeMarket("no"));

    await act(async () => byTestId(renderer.container, "outcome-slot-trigger").props.onPress());
    await act(async () => nativeSheetFake.sheet(SLOT_SHEET).completePresent());
    const sheet = byTestId(renderer.container, "outcome-slot-choice");
    expect(sheet.props.value).toBe("q-sf-no");
    expect(sheet.props.options).toEqual([
      { value: "q-sf-no", label: "sf" },
      { value: "q-ari-no", label: "ari" },
    ]);
    await act(async () => sheet.props.onSelect("q-ari-no"));
    // 关闭动画中还没切：切结果会换掉交易面上的票据，不压在离场中的 sheet 上做。
    expect(mocks.select).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet(SLOT_SHEET).dismissCalls).toBe(1);

    await act(async () => nativeSheetFake.sheet(SLOT_SHEET).completeDismiss());
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith({
      kind: "outcome",
      locator: "q-ari-no",
    });
    await act(async () => renderer.unmount());
  });

  it("划走结果选择 / 选当前结果：不切换", async () => {
    const renderer = await renderPanel(activeMarket("yes"));

    await act(async () => byTestId(renderer.container, "outcome-slot-trigger").props.onPress());
    await act(async () => nativeSheetFake.sheet(SLOT_SHEET).userDismiss());
    await act(async () => byTestId(renderer.container, "outcome-slot-trigger").props.onPress());
    await act(async () =>
      byTestId(renderer.container, "outcome-slot-choice").props.onSelect("q-sf-yes"),
    );

    expect(mocks.select).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet(SLOT_SHEET).mounted).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("standalone 二元没有结果选择器", async () => {
    const standalone = {
      ...activeMarket("yes"),
      browseMarket: { ...question, slots: [question.slots[0]!] },
    } as ActiveOutcomeMarket;
    const renderer = await renderPanel(standalone);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "outcome-slot-trigger"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

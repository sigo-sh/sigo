// 选币 sheet：Trade / 看图顶部币对打开的 `MarketList container="sheet"` 外壳 + 持有方接线。
// 断言对象：sheet 壳（Markets 标题 / 顶部搜索框 / sheet 列表门）与「确认 → 原生关闭完成后才切币」。
// 列表分类 / 搜索语义由 `MarketList.test.tsx` 钉，这里替成定值行。
import { act, createElement, useEffect } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";
import { SpotMarket } from "@sigla/spot/testing";

import { nativeSheetFake } from "../../ui/testing";
import type { MarketListRow } from "./marketListProjection";
import { projectSourceRow } from "./marketListRow.fixture";
import { MarketPickerSheet } from "./MarketPickerSheet";
import { useMarketPicker, type MarketPicker } from "./useMarketPicker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  picker: null as MarketPicker | null,
  rows: [] as ReadonlyArray<MarketListRow>,
  navigate: vi.fn(),
  push: vi.fn(),
  openTradeTarget: vi.fn(),
  activeTarget: { kind: "perp" as const, locator: "BTC" },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-keyboard-controller", () => ({ KeyboardAvoidingView: "View" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mocks.navigate, push: mocks.push }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const translate = (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id);
    return { _: translate, i18n: { _: translate } };
  },
}));
vi.mock("./useActiveTradeSurfaceTarget", () => ({
  useActiveTradeSurfaceTarget: () => mocks.activeTarget,
}));
vi.mock("../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    // 选币 sheet 用真 `Sheet`（原生库是 `nativeSheetFake` 替身）：确认 / 取消的结算时机是断言对象。
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    SheetHeader: ({ title, titleTestID }: { title: string; titleTestID: string }) =>
      React.createElement("SheetHeader", { testID: titleTestID, title }),
    SearchField: (props: Record<string, unknown>) => React.createElement("SearchField", props),
    SheetFlashList: "SheetFlashList",
    FlashList: "FlashList",
    GlassIconButton: "GlassIconButton",
    Icon: "Icon",
    Chip: "Chip",
    supportsLiquidGlass: () => false,
  };
});
// 列表本体有自己的件；这里只要「壳在场 + 点行交出哪一行」。
vi.mock("./MarketList", () => ({
  MarketList: ({
    container,
    onSelect,
    activeTarget,
  }: {
    container: string;
    onSelect: (row: MarketListRow) => void;
    activeTarget?: { kind: string; locator: string } | null;
  }) =>
    createElement(
      "View",
      {
        testID: "market-picker-sheet",
        "data-container": container,
        "data-active": activeTarget?.locator,
      },
      createElement("SheetHeader", { testID: "market-picker-title", title: "Markets" }),
      createElement("SearchField", {
        testID: "market-picker-search",
        placeholder: "Search markets",
      }),
      createElement(
        "SheetFlashList",
        { testID: "market-picker-results" },
        mocks.rows.map((row) =>
          createElement("Pressable", {
            key: row.key,
            testID: `market-picker-row-${row.display.testKey}`,
            onPress: () => onSelect(row),
            accessibilityState: {
              selected:
                activeTarget?.kind === row.display.selection.target.kind &&
                activeTarget.locator === row.display.selection.target.locator,
            },
          }),
        ),
      ),
    ),
}));
vi.mock("./tradeTarget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tradeTarget")>()),
  useTradeTargetSelection: () => ({ open: mocks.openTradeTarget, select: vi.fn() }),
}));

function perpRow(coin: string): MarketListRow {
  return projectSourceRow(
    {
      kind: "perp",
      market: new PerpMarket({
        coin,
        assetIndex: 0,
        szDecimals: 2,
        maxLeverage: 40,
        onlyIsolated: false,
        isDelisted: false,
      }),
      ctx: {
        markPx: "120",
        prevDayPx: "100",
        funding: "0.0001",
        openInterest: "1",
        dayNtlVlm: "9000",
        oraclePx: "120",
        midPx: null,
        premium: null,
      },
      annotation: undefined,
      category: undefined,
      quote: "USDC",
      isFavorite: false,
    },
    "mainnet",
  );
}

const SPOT_ROW = projectSourceRow(
  {
    kind: "spot",
    market: new SpotMarket({
      name: "HYPE",
      quote: "USDC",
      quoteTokenIdx: 0,
      wsCoin: "@107",
      tokenIdx: 1,
      assetIndex: 107,
      szDecimals: 2,
      tokenId: "0x00000000000000000000000000000001",
      isCanonical: false,
      isStrict: true,
    }),
    locator: "HYPE/USDC",
    ctx: {
      coin: "@107",
      markPx: "40",
      prevDayPx: "20",
      dayNtlVlm: "700",
      circulatingSupply: "1",
      midPx: null,
    },
    isFavorite: false,
  },
  "mainnet",
);

const BTC_ROW = perpRow("BTC");
const ETH_ROW = perpRow("ETH");

/** 打开选币 sheet 的那一面（交易 / 看图面的最小替身）：持有 picker，就地声明 sheet。 */
function PickerHarness({ keepSurface }: { readonly keepSurface: boolean }) {
  const picker = useMarketPicker({ keepSurface });
  useEffect(() => {
    mocks.picker = picker;
  });
  return createElement(MarketPickerSheet, { picker });
}

const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

/** 让 `open()` 在原生关闭完成后的续延（切市场 / 导航）跑完。 */
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function openPicker() {
  await act(async () => {
    void mocks.picker?.open();
  });
}

async function renderPicker({ keepSurface = false } = {}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  await act(async () => renderer.render(createElement(PickerHarness, { keepSurface })));
  await openPicker();
  return renderer;
}

function one(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

const press = (renderer: ReturnType<typeof createRoot>, testID: string) =>
  act(async () => one(renderer.container, testID).props.onPress());

describe("MarketPickerSheet（MarketList sheet，分类全表）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = [BTC_ROW, ETH_ROW, SPOT_ROW];
    mocks.activeTarget = { kind: "perp", locator: "BTC" };
  });

  it("壳照稿：large sheet、顶栏 Markets、搜索框、列表走 sheet 列表门；当前市场高亮", async () => {
    const renderer = await renderPicker();
    const sheet = nativeSheetFake.sheet("market-picker-native-sheet");
    expect(sheet.mounted).toBe(true);
    expect(one(renderer.container, "market-picker-title").props.title).toBe("Markets");
    expect(one(renderer.container, "market-picker-search").props.placeholder).toBe(
      "Search markets",
    );
    expect(one(renderer.container, "market-picker-results").type).toBe("SheetFlashList");
    expect(one(renderer.container, "market-picker-sheet").props["data-container"]).toBe("sheet");
    expect(one(renderer.container, "market-picker-row-BTC").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(one(renderer.container, "market-picker-row-ETH").props.accessibilityState).toEqual({
      selected: false,
    });
  });

  it("点 perp / spot：原地切币、不开详情，且在 sheet 原生关闭完成后才切", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderPicker();
    const sheet = nativeSheetFake.sheet("market-picker-native-sheet");
    await act(async () => sheet.completePresent());
    // 连点两行：本次请求只接纳第一下
    await act(async () => {
      one(renderer.container, "market-picker-row-BTC").props.onPress();
      one(renderer.container, "market-picker-row-ETH").props.onPress();
    });
    // 关闭动画还没完：市场不切（切到另一类市场会换掉持有本 sheet 的交易面）
    expect(mocks.openTradeTarget).not.toHaveBeenCalled();
    await act(async () => sheet.completeDismiss());
    await settle();
    expect(mocks.openTradeTarget).toHaveBeenCalledExactlyOnceWith(
      { kind: "perp", locator: "BTC" },
      expect.objectContaining({ keepSurface: false }),
    );
    nativeSheetFake.autoSettle = true;

    await openPicker();
    await press(renderer, "market-picker-row-HYPE-USDC");
    await settle();
    expect(mocks.openTradeTarget).toHaveBeenLastCalledWith(
      { kind: "spot", locator: "HYPE/USDC" },
      expect.objectContaining({ keepSurface: false }),
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("看图屏（keepSurface）同一只 sheet：切币留在原屏", async () => {
    const renderer = await renderPicker({ keepSurface: true });
    await press(renderer, "market-picker-row-ETH");
    await settle();
    expect(mocks.openTradeTarget).toHaveBeenCalledExactlyOnceWith(
      { kind: "perp", locator: "ETH" },
      expect.objectContaining({ keepSurface: true }),
    );
  });

  it("取消（✕ / 下拉）什么都不做", async () => {
    await renderPicker();
    await act(async () => nativeSheetFake.sheet("market-picker-native-sheet").userDismiss());
    await settle();
    expect(mocks.openTradeTarget).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("选中后立刻再 open：第二次 present 在切币之后（SIGLA-1569）", async () => {
    nativeSheetFake.autoSettle = false;
    const renderer = await renderPicker();
    const sheet = nativeSheetFake.sheet("market-picker-native-sheet");
    await act(async () => sheet.completePresent());
    const presentsBeforeSelect = sheet.presentCalls;
    await press(renderer, "market-picker-row-BTC");

    const reopenDone = vi.fn();
    void mocks.picker!.open().then(reopenDone);
    expect(sheet.presentCalls).toBe(presentsBeforeSelect);

    await act(async () => sheet.completeDismiss());
    await settle();
    expect(mocks.openTradeTarget).toHaveBeenCalledOnce();
    expect(sheet.presentCalls).toBe(presentsBeforeSelect + 1);

    await act(async () => sheet.completePresent());
    await act(async () => sheet.userDismiss());
    await settle();
    expect(reopenDone).toHaveBeenCalledOnce();
    nativeSheetFake.autoSettle = true;
  });
});

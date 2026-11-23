// SIGLA-890：充提资产选择 = 资产卡 + bottom sheet（设计稿 screen-transfer.jsx），不再整屏平铺。
// 卡自持真 `Sheet`（ADR-0233，原生库走 `nativeSheetFake`）：点卡呈现，断言 sheet 行（搜索 / ✓ / 选中即关），
// 选中 = 确认本次请求，回调在原生关闭完成后。
import { act, type ReactElement, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FundingAssetOption, FundingCapability } from "@sigla/funds";

import { nativeSheetFake } from "../../ui/testing";
import { FundingAssetChoice } from "./FundingAssetChoice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("nativewind", () => ({
  cssInterop: (component: unknown) => component,
  vars: (value: unknown) => value,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#00FF00", text3: "#999999" }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../platform/feedback/feedback", () => ({
  notify: vi.fn(),
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    Icon: "Ionicons",
    SheetHeader: ({ title }: { title: ReactNode }) =>
      React.createElement("Text", { testID: "sheet-title" }, title),
    ...(await vi.importActual("../../ui/patterns/search-field/SearchField")),
    SheetFlashList: ({
      data,
      renderItem,
      ListEmptyComponent,
    }: {
      data: ReadonlyArray<{ symbol: string }>;
      renderItem: (info: { item: { symbol: string } }) => ReactNode;
      ListEmptyComponent: ReactNode;
    }) =>
      data.length === 0
        ? ListEmptyComponent
        : data.map((item) =>
            React.createElement(React.Fragment, { key: item.symbol }, renderItem({ item })),
          ),
  };
});

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function capability(asset: string, label: string): FundingCapability {
  return {
    id: `unit:${asset}`,
    kind: "unit-deposit",
    direction: "deposit",
    asset,
    chain: { id: label.toLowerCase(), label },
    form: "address",
    minimum: "1",
    fee: null,
    eta: null,
    route: null,
  };
}

const OPTIONS: readonly FundingAssetOption[] = [
  { symbol: "USDC", capabilities: [capability("USDC", "Arbitrum")] },
  { symbol: "BTC", capabilities: [capability("BTC", "Bitcoin")] },
  { symbol: "SOL", capabilities: [capability("SOL", "Solana")] },
];

const mounted = new Set<ReturnType<typeof createRoot>>();

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<I18nProvider i18n={i18n}>{node}</I18nProvider>));
  mounted.add(renderer);
  return renderer;
}

// 卡与 sheet 同 testID 前缀：上一条用例的树不卸载，`nativeSheetFake.sheet(id)` 会认到旧的那只。
afterEach(() => {
  for (const renderer of mounted) act(() => renderer.unmount());
  mounted.clear();
});

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function requireTestId(container: TestInstance, testID: string): TestInstance {
  const found = byTestId(container, testID);
  if (found === undefined) throw new Error(`Missing testID=${testID}`);
  return found;
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

/** 点卡 ⇒ 卡自持的原生 sheet 呈现（large 档：长列表 + 搜索），返回它的宿主节点。 */
async function openPicker(container: TestInstance, testID: string) {
  await act(async () => requireTestId(container, testID).props.onPress());
  const native = nativeSheetFake.sheet(`${testID}-native-sheet`);
  expect(native.mounted).toBe(true);
  expect(native.detents).toEqual([1]);
  return {
    get body() {
      return requireTestId(container, `${testID}-sheet`);
    },
    native,
  };
}

describe("FundingAssetChoice", () => {
  beforeEach(() => {
    nativeSheetFake.reset();
  });

  it("多资产：只渲染一张当前资产卡，不平铺列表", () => {
    const { container } = render(
      <FundingAssetChoice
        direction="deposit"
        testID="deposit-asset"
        assetOptions={OPTIONS}
        selected="USDC"
        onSelect={vi.fn()}
      />,
    );

    const card = requireTestId(container, "deposit-asset");
    expect(card.props.accessibilityRole).toBe("button");
    expect(textOf(card)).toBe("USDC");
    expect(byTestId(container, "deposit-asset-BTC")).toBeUndefined();
  });

  it("单资产：卡不可点、无 chevron", () => {
    const { container } = render(
      <FundingAssetChoice
        direction="withdraw"
        testID="withdraw-asset"
        assetOptions={OPTIONS.slice(0, 1)}
        selected="USDC"
        onSelect={vi.fn()}
      />,
    );

    const card = requireTestId(container, "withdraw-asset");
    expect(card.props.onPress).toBeUndefined();
    expect(container.queryAll((element) => element.type === "Ionicons")).toHaveLength(0);
  });

  it("流程进行中：卡禁用", () => {
    const { container } = render(
      <FundingAssetChoice
        direction="deposit"
        testID="deposit-asset"
        assetOptions={OPTIONS}
        selected="USDC"
        onSelect={vi.fn()}
        disabled
      />,
    );

    expect(requireTestId(container, "deposit-asset").props.disabled).toBe(true);
  });

  it("Deposit sheet：标题、当前项 ✓，无图标 / 网络副标 / 余额列；只按符号搜索", async () => {
    const { container } = render(
      <FundingAssetChoice
        direction="deposit"
        testID="deposit-asset"
        assetOptions={OPTIONS}
        selected="BTC"
        onSelect={vi.fn()}
      />,
    );
    const { body } = await openPicker(container, "deposit-asset");

    expect(textOf(requireTestId(body, "sheet-title"))).toBe("Deposit asset");
    const btc = requireTestId(body, "deposit-asset-BTC");
    expect(btc.props.accessibilityState).toEqual({ selected: true });
    expect(textOf(btc)).toBe("BTC");
    expect(btc.queryAll((element) => element.type === "Ionicons")).toHaveLength(1);
    expect(requireTestId(body, "deposit-asset-USDC").props.accessibilityState).toEqual({
      selected: false,
    });

    const search = body.queryAll((element) => element.props.accessibilityRole === "search")[0];
    if (search === undefined) throw new Error("Missing search field");
    act(() => search.props.onChangeText("so"));
    expect(byTestId(body, "deposit-asset-SOL")).toBeDefined();
    expect(byTestId(body, "deposit-asset-BTC")).toBeUndefined();

    act(() => search.props.onChangeText("bitcoin"));
    expect(byTestId(body, "deposit-asset-BTC")).toBeUndefined();

    act(() => search.props.onChangeText("zzz"));
    expect(textOf(body)).toContain("No assets found.");
  });

  it("Withdraw sheet：同款纯符号行，不带余额列（对齐 HL 官方）", async () => {
    const { container } = render(
      <FundingAssetChoice
        direction="withdraw"
        testID="withdraw-asset"
        assetOptions={OPTIONS}
        selected="USDC"
        onSelect={vi.fn()}
      />,
    );
    const { body } = await openPicker(container, "withdraw-asset");

    expect(textOf(requireTestId(body, "sheet-title"))).toBe("Withdraw asset");
    expect(textOf(requireTestId(body, "withdraw-asset-BTC"))).toBe("BTC");
  });

  it("选中即关 sheet；选别的才回调（关闭完成后），选当前项 / 取消不回调", async () => {
    const onSelect = vi.fn();
    const { container } = render(
      <FundingAssetChoice
        direction="deposit"
        testID="deposit-asset"
        assetOptions={OPTIONS}
        selected="USDC"
        onSelect={onSelect}
      />,
    );
    const first = await openPicker(container, "deposit-asset");
    await act(async () => requireTestId(first.body, "deposit-asset-USDC").props.onPress());
    expect(first.native.mounted).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();

    // 下拉取消：保留原值。
    const cancelled = await openPicker(container, "deposit-asset");
    await act(async () => cancelled.native.userDismiss());
    expect(onSelect).not.toHaveBeenCalled();

    // 回调在原生关闭完成后才落定（换资产会清空父表单金额，不能压在关闭中的 sheet 上）。
    nativeSheetFake.autoSettle = false;
    const picked = await openPicker(container, "deposit-asset");
    await act(async () => picked.native.completePresent());
    await act(async () => requireTestId(picked.body, "deposit-asset-SOL").props.onPress());
    expect(picked.native.dismissCalls).toBeGreaterThan(0);
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => picked.native.completeDismiss());
    expect(onSelect).toHaveBeenCalledWith("SOL");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

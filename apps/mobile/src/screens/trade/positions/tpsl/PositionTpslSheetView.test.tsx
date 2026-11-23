// TP/SL sheet 的单位 / 类型选择器 = 叠放在 TP/SL sheet 上的原生子 sheet（ADR-0233，SIGLA-1913）。
// 判据：子 sheet 声明在父 body 里即叠放；选中改本腿草稿并只关子 sheet，父 sheet 与其草稿保留；取消不改值。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, Position } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { Sheet, useSheet, type SheetController } from "../../../../ui";
import { nativeSheetFake } from "../../../../ui/testing";
import { PositionTpslSheetView } from "./PositionTpslSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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
vi.mock("@lingui/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => {
    const t = (d: { message?: string; id?: string } | string) =>
      typeof d === "string" ? d : (d.message ?? d.id ?? "");
    return { t, _: t, i18n: { _: t, locale: "en-US" } };
  },
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ long: "long", short: "short", foreground: "fg", primary: "p" }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../../ui/foundation/toneClass")),
  Button: "Button",
  Divider: "Divider",
  Field: "Field",
  Icon: "Icon",
  LineTabs: "LineTabs",
  PercentSlider: "PercentSlider",
  SheetHeader: "SheetHeader",
  Stat: "Stat",
}));
vi.mock("../../orderTypeLabels", () => ({
  useOrderTypeLabels: () => ({ market: "Market", limit: "Limit" }),
}));
vi.mock("./useMobilePositionTpslFeedback", () => ({
  useMobilePositionTpslFeedback: () => ({ resolve: () => true, reject: () => undefined }),
}));

const market = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "SOL",
  signedSize: "2",
  entryPrice: "200",
  leverage: 10,
  marginMode: "cross",
});

/** 本腿类型标题（「Market Take profit」）——选择器改的是真草稿，标题跟着变。 */
function typeTitle(container: TestInstance, kind: "tp" | "sl"): string {
  return textOf(byTestId(container, `position-tpsl-${kind}-type`));
}

/** 本腿金额框的单位触发（挂在 `Field` 替身的 `right` 槽）。 */
function unitTrigger(container: TestInstance, kind: "tp" | "sl") {
  const [amount] = container.queryAll(
    (node) =>
      node.type === "Field" && node.props.right?.props.testID === `position-tpsl-${kind}-unit`,
  );
  if (amount === undefined) throw new Error(`missing ${kind} unit trigger`);
  return amount.props.right as { props: { onPress: () => void; children: ReactNode[] } };
}

/** 单位触发里印的单位符号（`%` / `$`）。 */
function unitLabel(container: TestInstance, kind: "tp" | "sl"): string {
  const label = unitTrigger(container, kind).props.children[0] as { props: { children: string } };
  return label.props.children;
}

function textOf(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

function byTestId(container: TestInstance, testID: string): TestInstance {
  const found = container.queryAll((node) => node.props.testID === testID);
  expect(found).toHaveLength(1);
  return found[0] as TestInstance;
}

async function renderInParentSheet() {
  let parent: SheetController<void> | undefined;
  function Host() {
    parent = useSheet();
    return (
      <Sheet controller={parent} testID="tpsl-parent-sheet">
        <PositionTpslSheetView
          position={position}
          market={market}
          markPrice="205"
          existingOrders={[]}
          onClose={vi.fn()}
        />
      </Sheet>
    );
  }
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Stat", "SheetHeader"] });
  // 真草稿 / 写动作 hook 跑在 fake perps runtime + 测试会话上（无 signer ⇒ 写动作恒禁用，本测不提交）。
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createTestPerpsRuntime({ markets: [market] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
          <TestAccountProvider>
            <TradingWriteIntentAdapterProvider
              gateKind="Ready"
              guard={() => true}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <Host />
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    void parent?.present();
  });
  return renderer;
}

beforeEach(() => {
  nativeSheetFake.reset();
});

describe("PositionTpslSheetView 选择器子 sheet（SIGLA-1913）", () => {
  it("点腿的类型标题即在 TP/SL sheet 上叠放选择器；选中改本腿类型、只关子 sheet", async () => {
    const renderer = await renderInParentSheet();
    expect(nativeSheetFake.sheet("tpsl-parent-sheet").mounted).toBe(true);
    expect(typeTitle(renderer.container, "sl")).toBe("Market Stop loss");

    await act(async () => byTestId(renderer.container, "position-tpsl-sl-type").props.onPress());
    expect(nativeSheetFake.sheet("position-tpsl-picker-sheet").mounted).toBe(true);

    await act(async () =>
      byTestId(renderer.container, "position-tpsl-picker-limit").props.onPress(),
    );

    expect(typeTitle(renderer.container, "sl")).toBe("Limit Stop loss");
    expect(typeTitle(renderer.container, "tp")).toBe("Market Take profit");
    expect(nativeSheetFake.sheet("position-tpsl-picker-sheet").mounted).toBe(false);
    // 父 sheet 仍在场：返回的是原表单，不是整栈收起。
    expect(nativeSheetFake.sheet("tpsl-parent-sheet").mounted).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("单位选择器同理：选中 PnL 只改本腿单位", async () => {
    const renderer = await renderInParentSheet();

    // 单位触发挂在金额框的 `right` 槽里（Field 是替身，槽内元素只停在 props 上）。
    expect(unitLabel(renderer.container, "tp")).toBe("%");
    await act(async () => unitTrigger(renderer.container, "tp").props.onPress());
    await act(async () => byTestId(renderer.container, "position-tpsl-picker-$").props.onPress());

    expect(unitLabel(renderer.container, "tp")).toBe("$");
    expect(unitLabel(renderer.container, "sl")).toBe("%");
    expect(nativeSheetFake.sheet("tpsl-parent-sheet").mounted).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("取消（下拉 / 遮罩 / ✕）只关子 sheet，不改任何值", async () => {
    const renderer = await renderInParentSheet();

    await act(async () => byTestId(renderer.container, "position-tpsl-tp-type").props.onPress());
    await act(async () => nativeSheetFake.sheet("position-tpsl-picker-sheet").userDismiss());

    expect(typeTitle(renderer.container, "tp")).toBe("Market Take profit");
    expect(nativeSheetFake.sheet("position-tpsl-picker-sheet").mounted).toBe(false);
    expect(nativeSheetFake.sheet("tpsl-parent-sheet").mounted).toBe(true);
    await act(async () => renderer.unmount());
  });
});

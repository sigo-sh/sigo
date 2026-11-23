import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type OrderBasis,
  type PerpsOrderTicketController,
  type PerpsOrderTicketSnapshot,
} from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";

import { OrderUnitSheet } from "./OrderUnitSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  dismissSheet: vi.fn(),
  selectedByTestID: new Map<string, boolean>(),
}));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    Pressable: (props: {
      readonly testID?: string;
      readonly accessibilityState?: { readonly selected?: boolean };
      readonly children?: ReactNode;
    }) => {
      if (props.testID !== undefined && props.accessibilityState?.selected !== undefined) {
        mocks.selectedByTestID.set(props.testID, props.accessibilityState.selected);
      }
      return createElement("Pressable", props);
    },
    Text: "Text",
    View: "View",
  };
});
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/core/macro", () => ({
  msg: (descriptor: unknown) => descriptor,
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { readonly children?: ReactNode; readonly message?: string }) =>
    message ?? children ?? null,
  useLingui: () => {
    const i18n = {
      _: (descriptor: string | { readonly id?: string; readonly message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? ""),
    };
    return { ...i18n, i18n };
  },
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children?: ReactNode }) => children ?? null,
  useLingui: () => ({
    t: (value: TemplateStringsArray) => value.join(""),
    i18n: {
      _: (descriptor: string | { readonly message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? ""),
    },
  }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
const onDone = () => {
  mocks.calls.push("dismiss");
  mocks.dismissSheet();
};
vi.mock("../../../../ui", async () => ({
  SheetHeader: "SheetHeader",
  ChoiceSheet: (await import("../../../../ui/testing")).ChoiceSheetFake,
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

type DispatchOutcome =
  | { readonly status: "accepted"; readonly changed: boolean; readonly inputFields: readonly [] }
  | {
      readonly status: "rejected";
      readonly rejection: { readonly code: "invalidSizePrecision"; readonly field: "size" };
    };

function createTicket(
  outcome: DispatchOutcome = { status: "accepted", changed: true, inputFields: [] },
) {
  let orderBasis: OrderBasis = "size";
  const listeners = new Set<() => void>();
  const getSnapshot = () =>
    ({ fields: { orderBasis, leverage: 25 } }) as unknown as PerpsOrderTicketSnapshot;
  const dispatch = vi.fn((intent: { readonly basis?: OrderBasis }) => {
    mocks.calls.push(`dispatch:${intent.basis}`);
    if (outcome.status === "accepted" && outcome.changed && intent.basis !== undefined) {
      orderBasis = intent.basis;
      listeners.forEach((listener) => listener());
    }
    return outcome;
  });
  const ticket = {
    display: {
      getSnapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    dispatch,
  } as unknown as PerpsOrderTicketController;
  return { dispatch, ticket };
}

function option(container: TestInstance, basis: OrderBasis): TestInstance {
  const matches = container.queryAll(
    (element) => element.props.testID === `order-size-unit-${basis}`,
  );
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("OrderUnitSheet", () => {
  beforeEach(() => {
    mocks.calls.length = 0;
    mocks.dismissSheet.mockReset();
    mocks.selectedByTestID.clear();
  });

  // 偏好发布归 ticket 的偏好 port（SIGLA-968，内核 runtime 直测覆盖），本件只发 intent。
  it("选择后在关闭动画期间立即发布新的选中态", async () => {
    const { dispatch, ticket } = createTicket();
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <OrderUnitSheet ticket={ticket} market={market} exitRatio={exitRatio} onDone={onDone} />,
      ),
    );
    let selectedAtDismiss = false;
    mocks.dismissSheet.mockImplementation(() => {
      selectedAtDismiss = mocks.selectedByTestID.get("order-size-unit-value") ?? false;
    });

    expect(option(renderer.container, "size").props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { selected: true },
    });

    await act(async () => option(renderer.container, "value").props.onPress());

    expect(dispatch).toHaveBeenCalledWith({ type: "switchSizeBasis", basis: "value" });
    expect(option(renderer.container, "size").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(option(renderer.container, "value").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(selectedAtDismiss).toBe(true);
    expect(mocks.calls).toEqual(["dispatch:value", "dismiss"]);
    expect(exitRatio).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("transition 被拒绝时保留原选择、不关闭 sheet", async () => {
    const { ticket } = createTicket({
      status: "rejected",
      rejection: { code: "invalidSizePrecision", field: "size" },
    });
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <OrderUnitSheet ticket={ticket} market={market} exitRatio={exitRatio} onDone={onDone} />,
      ),
    );

    await act(async () => option(renderer.container, "value").props.onPress());

    expect(option(renderer.container, "size").props.accessibilityState).toEqual({ selected: true });
    expect(option(renderer.container, "value").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(mocks.calls).toEqual(["dispatch:value"]);
    expect(mocks.dismissSheet).not.toHaveBeenCalled();
    expect(exitRatio).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("点已选中项直接关闭 sheet，不发 dispatch", async () => {
    const { dispatch, ticket } = createTicket();
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <OrderUnitSheet ticket={ticket} market={market} exitRatio={exitRatio} onDone={onDone} />,
      ),
    );

    await act(async () => option(renderer.container, "size").props.onPress());

    expect(dispatch).not.toHaveBeenCalled();
    expect(option(renderer.container, "size").props.accessibilityState).toEqual({ selected: true });
    expect(mocks.calls).toEqual(["dismiss"]);
    expect(exitRatio).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("margin 成功时照常切档并关闭", async () => {
    const { ticket } = createTicket();
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <OrderUnitSheet ticket={ticket} market={market} exitRatio={exitRatio} onDone={onDone} />,
      ),
    );

    await act(async () => option(renderer.container, "margin").props.onPress());

    expect(option(renderer.container, "margin").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(mocks.calls).toEqual(["dispatch:margin", "dismiss"]);
    expect(exitRatio).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});

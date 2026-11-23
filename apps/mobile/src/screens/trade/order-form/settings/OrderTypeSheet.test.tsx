import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  OrderTypeTab,
  PerpsOrderTicketController,
  PerpsOrderTicketSnapshot,
} from "@sigla/perps";

import { OrderTypeSheet } from "./OrderTypeSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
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
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { readonly children?: ReactNode; readonly message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({
    _: (descriptor: string | { readonly id?: string; readonly message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? ""),
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children?: ReactNode }) => children ?? null,
  useLingui: () => ({
    t: (value: TemplateStringsArray) => value.join(""),
  }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
vi.mock("../../../../ui", () => ({
  Icon: "Ionicons",
  SheetHeader: "SheetHeader",
}));
vi.mock("../../orderTypeLabels", () => ({
  PERPS_BASIC_ORDER_TYPES: ["market", "limit"],
  PERPS_PRO_ORDER_TYPES: [],
  useOrderTypeLabels: () => ({ market: "Market", limit: "Limit" }),
}));

type DispatchOutcome =
  | { readonly status: "accepted"; readonly changed: boolean; readonly inputFields: readonly [] }
  | {
      readonly status: "rejected";
      readonly rejection: { readonly code: "invalidPricePrecision"; readonly field: "price" };
    };

function createTicket(
  outcome: DispatchOutcome = { status: "accepted", changed: true, inputFields: [] },
) {
  let tab: OrderTypeTab = "market";
  const listeners = new Set<() => void>();
  const getSnapshot = () => ({ fields: { tab } }) as unknown as PerpsOrderTicketSnapshot;
  const dispatch = vi.fn((intent: { readonly orderType?: OrderTypeTab }) => {
    if (outcome.status === "accepted" && outcome.changed && intent.orderType !== undefined) {
      tab = intent.orderType;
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

function option(container: TestInstance, tab: OrderTypeTab): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === `order-type-${tab}`);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("OrderTypeSheet", () => {
  beforeEach(() => {
    mocks.dismissSheet.mockReset();
    mocks.selectedByTestID.clear();
  });

  it("选择后在关闭动画期间立即发布新的选中态", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<OrderTypeSheet ticket={ticket} onDone={mocks.dismissSheet} />),
    );
    let selectedAtDismiss = false;
    mocks.dismissSheet.mockImplementation(() => {
      selectedAtDismiss = mocks.selectedByTestID.get("order-type-limit") ?? false;
    });

    expect(option(renderer.container, "market").props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { selected: true },
    });

    await act(async () => option(renderer.container, "limit").props.onPress());

    expect(dispatch).toHaveBeenCalledWith({ type: "switchOrderType", orderType: "limit" });
    expect(option(renderer.container, "market").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(option(renderer.container, "limit").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(selectedAtDismiss).toBe(true);
    expect(mocks.dismissSheet).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("transition 被拒绝时保留原选择且不关闭 sheet", async () => {
    const { ticket } = createTicket({
      status: "rejected",
      rejection: { code: "invalidPricePrecision", field: "price" },
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<OrderTypeSheet ticket={ticket} onDone={mocks.dismissSheet} />),
    );

    await act(async () => option(renderer.container, "limit").props.onPress());

    expect(option(renderer.container, "market").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(option(renderer.container, "limit").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(mocks.dismissSheet).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("点已选中项直接关闭 sheet，不发 dispatch", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<OrderTypeSheet ticket={ticket} onDone={mocks.dismissSheet} />),
    );

    await act(async () => option(renderer.container, "market").props.onPress());

    expect(dispatch).not.toHaveBeenCalled();
    expect(option(renderer.container, "market").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(mocks.dismissSheet).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});

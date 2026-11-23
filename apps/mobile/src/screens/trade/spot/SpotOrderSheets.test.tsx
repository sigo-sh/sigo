import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SpotOrderTicketController,
  SpotOrderTicketSnapshot,
  SpotOrderTypeTab,
  TimeInForce,
} from "@sigla/spot";
import { SpotMarket } from "@sigla/spot/testing";

import { SpotOrderTypeSheet } from "./SpotOrderTypeSheet";
import { SpotOrderUnitSheet, type SpotOrderBasis } from "./SpotOrderUnitSheet";
import { SpotTifSheet } from "./SpotTifSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  onDone: vi.fn(),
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
vi.mock("@lingui/core/macro", () => ({ msg: (descriptor: unknown) => descriptor }));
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
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  SheetHeader: "SheetHeader",
  ChoiceSheet: (await import("../../../ui/testing")).ChoiceSheetFake,
}));
vi.mock("../orderTypeLabels", () => ({
  useOrderTypeLabels: () => ({
    market: "Market",
    limit: "Limit",
    chase: "Chase",
    scale: "Scale",
    twap: "TWAP",
  }),
}));

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: true,
});

function createTicket({
  acceptsBasis = true,
  acceptsOrderType = true,
  acceptsTif = true,
}: {
  readonly acceptsBasis?: boolean;
  readonly acceptsOrderType?: boolean;
  readonly acceptsTif?: boolean;
} = {}) {
  let orderType: SpotOrderTypeTab = "market";
  let orderBasis: SpotOrderBasis = "size";
  let tif: TimeInForce = "Gtc";
  const listeners = new Set<() => void>();
  const getSnapshot = () =>
    ({ fields: { orderType, orderBasis, tif } }) as unknown as SpotOrderTicketSnapshot;
  const dispatch = vi.fn(
    (intent: {
      readonly type: "switchOrderType" | "switchSizeBasis" | "setTimeInForce";
      readonly orderType?: SpotOrderTypeTab;
      readonly basis?: SpotOrderBasis;
      readonly timeInForce?: TimeInForce;
    }) => {
      if (intent.type === "switchOrderType" && intent.orderType !== undefined) {
        if (!acceptsOrderType)
          return { status: "accepted" as const, changed: false, inputFields: [] };
        orderType = intent.orderType;
      }
      if (intent.type === "switchSizeBasis") {
        if (!acceptsBasis) return { status: "accepted" as const, changed: false, inputFields: [] };
        if (intent.basis !== undefined) orderBasis = intent.basis;
      }
      if (intent.type === "setTimeInForce") {
        if (!acceptsTif) return { status: "accepted" as const, changed: false, inputFields: [] };
        if (intent.timeInForce !== undefined) tif = intent.timeInForce;
      }
      listeners.forEach((listener) => listener());
      return { status: "accepted" as const, changed: true, inputFields: [] };
    },
  );
  const ticket = {
    display: {
      getSnapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    dispatch,
  } as unknown as SpotOrderTicketController;
  return { dispatch, ticket };
}

function option(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("SpotOrderTypeSheet", () => {
  beforeEach(() => {
    mocks.onDone.mockReset();
    mocks.selectedByTestID.clear();
  });

  it("选择后在关闭动画期间立即发布新的选中态", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderTypeSheet ticket={ticket} onDone={mocks.onDone} />),
    );
    let selectedAtDismiss = false;
    mocks.onDone.mockImplementation(() => {
      selectedAtDismiss = mocks.selectedByTestID.get("order-type-limit") ?? false;
    });

    expect(option(renderer.container, "order-type-market").props.accessibilityState).toEqual({
      selected: true,
    });

    await act(async () => option(renderer.container, "order-type-limit").props.onPress());

    expect(dispatch).toHaveBeenCalledWith({ type: "switchOrderType", orderType: "limit" });
    expect(option(renderer.container, "order-type-market").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(option(renderer.container, "order-type-limit").props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { selected: true },
    });
    expect(selectedAtDismiss).toBe(true);
    expect(mocks.onDone).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("transition 未生效时保留原选择且不关闭 sheet", async () => {
    const { ticket } = createTicket({ acceptsOrderType: false });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderTypeSheet ticket={ticket} onDone={mocks.onDone} />),
    );

    await act(async () => option(renderer.container, "order-type-limit").props.onPress());

    expect(option(renderer.container, "order-type-market").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(option(renderer.container, "order-type-limit").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(mocks.onDone).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("点已选中项直接关闭 sheet，不发 dispatch", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderTypeSheet ticket={ticket} onDone={mocks.onDone} />),
    );

    await act(async () => option(renderer.container, "order-type-market").props.onPress());

    expect(dispatch).not.toHaveBeenCalled();
    expect(option(renderer.container, "order-type-market").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(mocks.onDone).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});

describe("SpotOrderUnitSheet", () => {
  beforeEach(() => {
    mocks.onDone.mockReset();
    mocks.selectedByTestID.clear();
  });

  it("档位顺序 quote → base，对齐官方与 perps（SIGLA-1110）", async () => {
    const { ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <SpotOrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={vi.fn()}
          onDone={mocks.onDone}
        />,
      ),
    );

    expect(
      [...mocks.selectedByTestID.keys()].filter((id) => id.startsWith("spot-order-size-unit-")),
    ).toEqual(["spot-order-size-unit-value", "spot-order-size-unit-size"]);
    await act(async () => renderer.unmount());
  });

  it("选择后在关闭动画期间立即发布新的选中态", async () => {
    const { dispatch, ticket } = createTicket();
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <SpotOrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={exitRatio}
          onDone={mocks.onDone}
        />,
      ),
    );
    let selectedAtDismiss = false;
    mocks.onDone.mockImplementation(() => {
      selectedAtDismiss = mocks.selectedByTestID.get("spot-order-size-unit-value") ?? false;
    });

    expect(
      option(renderer.container, "spot-order-size-unit-size").props.accessibilityState,
    ).toEqual({ selected: true });

    await act(async () => option(renderer.container, "spot-order-size-unit-value").props.onPress());

    expect(dispatch).toHaveBeenCalledWith({ type: "switchSizeBasis", basis: "value" });
    expect(
      option(renderer.container, "spot-order-size-unit-size").props.accessibilityState,
    ).toEqual({ selected: false });
    expect(option(renderer.container, "spot-order-size-unit-value").props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { selected: true },
    });
    expect(selectedAtDismiss).toBe(true);
    expect(mocks.onDone).toHaveBeenCalledOnce();
    expect(exitRatio).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("transition 被拒绝时保留原选择且不关闭 sheet", async () => {
    const { ticket } = createTicket({ acceptsBasis: false });
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <SpotOrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={exitRatio}
          onDone={mocks.onDone}
        />,
      ),
    );

    await act(async () => option(renderer.container, "spot-order-size-unit-value").props.onPress());

    expect(
      option(renderer.container, "spot-order-size-unit-size").props.accessibilityState,
    ).toEqual({ selected: true });
    expect(mocks.onDone).not.toHaveBeenCalled();
    expect(exitRatio).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("点已选中项直接关闭 sheet，不发 dispatch", async () => {
    const { dispatch, ticket } = createTicket();
    const exitRatio = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <SpotOrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={exitRatio}
          onDone={mocks.onDone}
        />,
      ),
    );

    await act(async () => option(renderer.container, "spot-order-size-unit-size").props.onPress());

    expect(dispatch).not.toHaveBeenCalled();
    expect(
      option(renderer.container, "spot-order-size-unit-size").props.accessibilityState,
    ).toEqual({ selected: true });
    expect(mocks.onDone).toHaveBeenCalledOnce();
    expect(exitRatio).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

describe("SpotTifSheet", () => {
  beforeEach(() => {
    mocks.onDone.mockReset();
    mocks.selectedByTestID.clear();
  });

  it("选中即 dispatch 协议档位，并在新选中态提交后才关闭", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<SpotTifSheet ticket={ticket} onDone={mocks.onDone} />));

    expect(
      option(renderer.container, "spot-order-time-in-force-gtc").props.accessibilityState,
    ).toEqual({ selected: true });

    await act(async () =>
      option(renderer.container, "spot-order-time-in-force-alo").props.onPress(),
    );

    expect(dispatch).toHaveBeenCalledWith({ type: "setTimeInForce", timeInForce: "Alo" });
    expect(
      option(renderer.container, "spot-order-time-in-force-alo").props.accessibilityState,
    ).toEqual({ selected: true });
    expect(mocks.onDone).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("transition 未生效时保留原档且不关闭 sheet", async () => {
    const { ticket } = createTicket({ acceptsTif: false });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<SpotTifSheet ticket={ticket} onDone={mocks.onDone} />));

    await act(async () =>
      option(renderer.container, "spot-order-time-in-force-ioc").props.onPress(),
    );

    expect(
      option(renderer.container, "spot-order-time-in-force-gtc").props.accessibilityState,
    ).toEqual({ selected: true });
    expect(mocks.onDone).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

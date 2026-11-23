// 永续 TIF sheet 容器：选中即 dispatch；被 order-ticket 拒（或未改变）时保留原档且不关 sheet。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PerpsOrderTicketController,
  PerpsOrderTicketSnapshot,
  TifSelection,
} from "@sigla/perps";

import { OrderTifSheet } from "./OrderTifSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ dismissSheet: vi.fn() }));

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  return {
    Pressable: (props: Record<string, unknown>) => createElement("Pressable", props),
    Text: "Text",
    View: "View",
  };
});
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const i18n = {
      _: (descriptor: string | { readonly message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? ""),
    };
    return { ...i18n, i18n };
  },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (value: TemplateStringsArray) => value.join("") }),
}));
vi.mock("../../../../ui", async () => ({
  ChoiceSheet: (await import("../../../../ui/testing")).ChoiceSheetFake,
}));

type DispatchOutcome =
  | { readonly status: "accepted"; readonly changed: boolean; readonly inputFields: readonly [] }
  | {
      readonly status: "rejected";
      readonly rejection: { readonly code: "invalidSizePrecision"; readonly field: "size" };
    };

function createTicket(
  outcome: DispatchOutcome = { status: "accepted", changed: true, inputFields: [] },
) {
  let tif: TifSelection = "Gtc";
  const listeners = new Set<() => void>();
  const dispatch = vi.fn((intent: { readonly timeInForce?: TifSelection }) => {
    if (outcome.status === "accepted" && outcome.changed && intent.timeInForce !== undefined) {
      tif = intent.timeInForce;
      listeners.forEach((listener) => listener());
    }
    return outcome;
  });
  const ticket = {
    display: {
      getSnapshot: () => ({ fields: { tif } }) as unknown as PerpsOrderTicketSnapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    dispatch,
  } as unknown as PerpsOrderTicketController;
  return { dispatch, ticket };
}

function option(container: TestInstance, suffix: string): TestInstance {
  const matches = container.queryAll(
    (element) => element.props.testID === `order-time-in-force-${suffix}`,
  );
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("OrderTifSheet", () => {
  beforeEach(() => mocks.dismissSheet.mockReset());

  it("选中即 dispatch 协议档位，并在新选中态提交后才关闭", async () => {
    const { dispatch, ticket } = createTicket();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(
      async () =>
        renderer.render(
          <OrderTifSheet ticket={ticket} onDone={mocks.dismissSheet} />,
        ) as unknown as ReactNode,
    );

    expect(option(renderer.container, "gtc").props.accessibilityState).toEqual({ selected: true });

    await act(async () => option(renderer.container, "alo").props.onPress());

    expect(dispatch).toHaveBeenCalledWith({ type: "setTimeInForce", timeInForce: "Alo" });
    expect(option(renderer.container, "alo").props.accessibilityState).toEqual({ selected: true });
    expect(mocks.dismissSheet).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });

  it.each([
    { status: "accepted", changed: false, inputFields: [] } as const,
    { status: "rejected", rejection: { code: "invalidSizePrecision", field: "size" } } as const,
  ])("transition 未生效时保留原档且不关 sheet", async (outcome) => {
    const { ticket } = createTicket(outcome);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(
      async () =>
        renderer.render(
          <OrderTifSheet ticket={ticket} onDone={mocks.dismissSheet} />,
        ) as unknown as ReactNode,
    );

    await act(async () => option(renderer.container, "ioc").props.onPress());

    expect(option(renderer.container, "gtc").props.accessibilityState).toEqual({ selected: true });
    expect(mocks.dismissSheet).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

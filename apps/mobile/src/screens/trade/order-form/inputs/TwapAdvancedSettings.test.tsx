import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  OrderDraftIssue,
  OrderDraftIssueField,
  PerpMarket,
  PerpsOrderTicketController,
} from "@sigla/perps";

import { TwapAdvancedSettings } from "./TwapAdvancedSettings";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../../OrderNumField", () => ({
  OrderNumField: (props: { testID?: string; invalid?: boolean; value?: string }) =>
    createElement("OrderNumField", props),
}));

const mocks = vi.hoisted(() => ({
  fields: {
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    twapTriggerRelation: null as "above" | "below" | null,
  },
  dispatch: vi.fn(),
}));

vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  Checkbox: "Checkbox",
}));
vi.mock("../../PerpsOrderTicketContext", () => ({
  usePerpsOrderTicketContext: () =>
    ({
      display: { getSnapshot: () => ({ fields: mocks.fields }), subscribe: () => () => undefined },
      dispatch: mocks.dispatch,
    }) as unknown as PerpsOrderTicketController,
}));

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function countByTestId(container: TestInstance, testID: string): number {
  return container.queryAll((element) => element.props.testID === testID).length;
}

const NO_FEEDBACK: ReadonlyMap<OrderDraftIssueField, OrderDraftIssue> = new Map();
// 内核按方向把价格护栏落到可聚焦字段：买侧上限、卖侧下限。
const MAX_BOUND: OrderDraftIssue = { code: "invalidTwapPriceBound", field: "twapMaxPrice" };
const MIN_BOUND: OrderDraftIssue = { code: "invalidTwapPriceBound", field: "twapMinPrice" };

function feedback(
  ...issues: OrderDraftIssue[]
): ReadonlyMap<OrderDraftIssueField, OrderDraftIssue> {
  return new Map(
    issues.flatMap((issue) => (issue.field === "form" ? [] : [[issue.field, issue] as const])),
  );
}

describe("TwapAdvancedSettings", () => {
  beforeEach(() => {
    mocks.fields = {
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
      twapTriggerRelation: null,
    };
    mocks.dispatch.mockReset();
    mocks.dispatch.mockImplementation((intent: { type: string; enabled?: boolean }) => {
      if (intent.type === "toggleTwapAdvanced") {
        mocks.fields = {
          ...mocks.fields,
          twapAdvancedEnabled: intent.enabled ?? false,
        };
      }
      return true;
    });
  });

  it("开启时展示 Trigger / Max / Min，关闭只翻开关、不动已填值（SIGLA-1134）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );

    const toggle = getByTestId(renderer.container, "twap-advanced-toggle");
    expect(toggle.props.accessibilityState).toEqual({ checked: false });

    await act(async () => {
      toggle.props.onPress();
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      );
    });
    getByTestId(renderer.container, "twap-trigger-price");
    getByTestId(renderer.container, "twap-max-price");
    getByTestId(renderer.container, "twap-min-price");

    await act(async () => {
      mocks.fields = {
        ...mocks.fields,
        twapTriggerPrice: "100",
        twapMaxPrice: "110",
        twapMinPrice: "90",
      };
      getByTestId(renderer.container, "twap-advanced-toggle").props.onPress();
    });

    expect(mocks.fields).toMatchObject({
      twapAdvancedEnabled: false,
      twapTriggerPrice: "100",
      twapMaxPrice: "110",
      twapMinPrice: "90",
    });

    await act(async () => renderer.unmount());
  });

  it.each([
    ["above", "Trigger Price (Above)"],
    ["below", "Trigger Price (Below)"],
    [null, "Trigger Price"],
  ] as const)("trigger 关系 %s → 标签 %s", async (relation, label) => {
    mocks.fields = { ...mocks.fields, twapAdvancedEnabled: true, twapTriggerRelation: relation };
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-trigger-price").props.label).toBe(label);
    await act(async () => renderer.unmount());
  });

  it("把逐侧字段反馈映射为 trigger 与 bound 错误态", async () => {
    mocks.fields = { ...mocks.fields, twapAdvancedEnabled: true };
    const buyFeedback = feedback(
      { code: "invalidTwapTrigger", field: "twapTriggerPrice" },
      MAX_BOUND,
    );
    const sellFeedback = feedback(MIN_BOUND);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="buy"
          buyFeedback={buyFeedback}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );

    expect(getByTestId(renderer.container, "twap-trigger-price").props.invalid).toBe(true);
    expect(getByTestId(renderer.container, "twap-max-price").props.invalid).toBe(true);
    expect(getByTestId(renderer.container, "twap-min-price").props.invalid).toBe(false);

    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="sell"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={sellFeedback}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-trigger-price").props.invalid).toBe(false);
    expect(getByTestId(renderer.container, "twap-max-price").props.invalid).toBe(false);
    expect(getByTestId(renderer.container, "twap-min-price").props.invalid).toBe(true);

    await act(async () => renderer.unmount());
  });
  it("single-submit 只渲染当前方向的边界字段，dual-submit 两条都在", async () => {
    mocks.fields = { ...mocks.fields, twapAdvancedEnabled: true };
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    getByTestId(renderer.container, "twap-trigger-price");
    expect(countByTestId(renderer.container, "twap-max-price")).toBe(1);
    expect(countByTestId(renderer.container, "twap-min-price")).toBe(0);

    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="sell"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(countByTestId(renderer.container, "twap-max-price")).toBe(0);
    expect(countByTestId(renderer.container, "twap-min-price")).toBe(1);

    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="dual-submit"
          side="sell"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(countByTestId(renderer.container, "twap-max-price")).toBe(1);
    expect(countByTestId(renderer.container, "twap-min-price")).toBe(1);

    await act(async () => renderer.unmount());
  });

  it("single-submit 下不可见那一侧的 bound 裁决不外溢到字段与错误文案", async () => {
    mocks.fields = { ...mocks.fields, twapAdvancedEnabled: true };
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={feedback(MIN_BOUND)}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-max-price").props.invalid).toBe(false);
    expect(countByTestId(renderer.container, "twap-price-bound-error")).toBe(0);

    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="buy"
          buyFeedback={feedback(MAX_BOUND)}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-max-price").props.invalid).toBe(true);
    expect(countByTestId(renderer.container, "twap-price-bound-error")).toBe(1);

    await act(async () => renderer.unmount());
  });

  it("single-submit 切换方向只换可见字段，另一侧已填值原样留在草稿里", async () => {
    mocks.fields = {
      ...mocks.fields,
      twapAdvancedEnabled: true,
      twapMaxPrice: "110",
      twapMinPrice: "90",
    };
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="buy"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-max-price").props.value).toBe("110");

    await act(async () =>
      renderer.render(
        <TwapAdvancedSettings
          market={{} as PerpMarket}
          entryMode="single-submit"
          side="sell"
          buyFeedback={NO_FEEDBACK}
          sellFeedback={NO_FEEDBACK}
        />,
      ),
    );
    expect(getByTestId(renderer.container, "twap-min-price").props.value).toBe("90");
    expect(mocks.fields.twapMaxPrice).toBe("110");
    expect(mocks.dispatch).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

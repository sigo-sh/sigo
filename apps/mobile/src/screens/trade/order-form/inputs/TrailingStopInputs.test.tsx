import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  OrderDraftIssue,
  OrderDraftIssueField,
  PerpMarket,
  PerpsOrderTicketController,
  TrailingRetracementUnit,
} from "@sigla/perps";

import { TrailingActivationField, TrailingRetracementInput } from "./TrailingStopInputs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) =>
    message ?? children ?? null,
  useLingui: () => ({
    t: (strings: TemplateStringsArray) => strings.join(""),
    _: (message: string | { id?: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
    i18n: {
      _: (message: string | { id?: string; message?: string }) =>
        typeof message === "string" ? message : (message.message ?? message.id ?? ""),
    },
  }),
}));
vi.mock("../../../../ui", () => ({
  Chip: ({
    children,
    onPress,
    testID,
    on,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    on?: boolean;
  }) =>
    createElement(
      "Pressable",
      { onPress, testID, accessibilityState: { selected: on } },
      createElement("Text", null, children),
    ),
  FieldError: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement("Text", { testID }, children),
  Checkbox: "Checkbox",
}));
vi.mock("../../OrderNumField", () => ({
  OrderNumField: (props: {
    testID?: string;
    value?: string;
    decimals?: number;
    kind?: string;
    invalid?: boolean;
    onChange?: (value: string) => void;
    trailing?: ReactNode;
  }) => createElement("OrderNumField", props, props.trailing),
}));

const mocks = vi.hoisted(() => ({
  fields: {
    side: "buy" as "buy" | "sell",
    trailingRetracement: "",
    trailingRetracementUnit: "percent" as TrailingRetracementUnit,
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
  },
  buyFeedback: new Map<OrderDraftIssueField, OrderDraftIssue>(),
  sellFeedback: new Map<OrderDraftIssueField, OrderDraftIssue>(),
  dispatch: vi.fn(() => ({ status: "accepted" as const, changed: true, inputFields: [] })),
}));

vi.mock("../../PerpsOrderTicketContext", () => ({
  usePerpsOrderTicketContext: () =>
    ({
      display: {
        getSnapshot: () => ({
          fields: mocks.fields,
          buy: { feedback: mocks.buyFeedback },
          sell: { feedback: mocks.sellFeedback },
        }),
        subscribe: () => () => undefined,
      },
      dispatch: mocks.dispatch,
    }) as unknown as PerpsOrderTicketController,
}));

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

describe("TrailingRetracementInput", () => {
  beforeEach(() => {
    mocks.fields = {
      side: "buy",
      trailingRetracement: "",
      trailingRetracementUnit: "percent",
      trailingActivationEnabled: false,
      trailingActivationPrice: "",
    };
    mocks.buyFeedback = new Map();
    mocks.sellFeedback = new Map();
    mocks.dispatch.mockClear();
  });

  it("% 档给出 5% / 10% 快捷键，点 10% 写入回撤", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingRetracementInput />));

    expect(getByTestId(renderer.container, "trailing-retracement-input").props.decimals).toBe(4);
    expect(queryByTestId(renderer.container, "trailing-retracement-preset-5")).toBeDefined();
    await act(async () => {
      getByTestId(renderer.container, "trailing-retracement-preset-10").props.onPress();
    });
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTrailingStop",
      patch: { trailingRetracement: "10" },
    });

    await act(async () => renderer.unmount());
  });

  it("% 档点单位切换，派发 absolute，不自己改已填的回撤", async () => {
    mocks.fields.trailingRetracement = "5";
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingRetracementInput />));

    await act(async () => {
      getByTestId(renderer.container, "trailing-retracement-unit").props.onPress();
    });
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTrailingStop",
      patch: { trailingRetracementUnit: "absolute" },
    });

    await act(async () => renderer.unmount());
  });

  it("切到 USDC 档后快捷键消失，且不再套 4 位小数闸", async () => {
    mocks.fields.trailingRetracementUnit = "absolute";
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingRetracementInput />));

    expect(getByTestId(renderer.container, "trailing-retracement-input").props.decimals).toBe(
      undefined,
    );
    expect(queryByTestId(renderer.container, "trailing-retracement-preset-5")).toBeUndefined();
    expect(queryByTestId(renderer.container, "trailing-retracement-preset-10")).toBeUndefined();

    await act(async () => {
      getByTestId(renderer.container, "trailing-retracement-unit").props.onPress();
    });
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTrailingStop",
      patch: { trailingRetracementUnit: "percent" },
    });

    await act(async () => renderer.unmount());
  });

  it("回撤字段反馈亮红并印内核文案", async () => {
    mocks.buyFeedback = new Map([
      ["trailingRetracement", { code: "missingTrailingRetracement", field: "trailingRetracement" }],
    ]);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingRetracementInput />));

    expect(getByTestId(renderer.container, "trailing-retracement-input").props.invalid).toBe(true);
    expect(getByTestId(renderer.container, "trailing-retracement-error").children.join("")).toBe(
      "Enter a retracement",
    );

    await act(async () => renderer.unmount());
  });
});

describe("TrailingActivationField", () => {
  beforeEach(() => {
    mocks.fields = {
      side: "sell",
      trailingRetracement: "5",
      trailingRetracementUnit: "percent",
      trailingActivationEnabled: false,
      trailingActivationPrice: "",
    };
    mocks.buyFeedback = new Map();
    mocks.sellFeedback = new Map();
    mocks.dispatch.mockClear();
  });

  it("默认不勾，不渲染激活价输入", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingActivationField market={{} as PerpMarket} />));

    expect(queryByTestId(renderer.container, "trailing-activation-input")).toBeUndefined();
    await act(async () => {
      getByTestId(renderer.container, "trailing-activation-checkbox").props.onPress();
    });
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTrailingStop",
      patch: { trailingActivationEnabled: true },
    });

    await act(async () => renderer.unmount());
  });

  it("勾选后输入按当前 side 量化，空激活价在反馈出现时亮红", async () => {
    mocks.fields.trailingActivationEnabled = true;
    mocks.sellFeedback = new Map([
      [
        "trailingActivationPrice",
        { code: "missingTrailingActivationPrice", field: "trailingActivationPrice" },
      ],
    ]);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TrailingActivationField market={{} as PerpMarket} />));

    const input = getByTestId(renderer.container, "trailing-activation-input");
    expect(input.props.kind).toBe("price");
    expect(input.props.side).toBe("sell");
    expect(input.props.invalid).toBe(true);
    await act(async () => input.props.onChange("2600"));
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTrailingStop",
      patch: { trailingActivationPrice: "2600" },
    });

    await act(async () => renderer.unmount());
  });
});

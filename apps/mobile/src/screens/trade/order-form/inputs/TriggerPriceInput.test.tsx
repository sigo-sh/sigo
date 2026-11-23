import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  OrderDraftIssue,
  OrderDraftIssueField,
  PerpMarket,
  PerpsOrderTicketController,
} from "@sigla/perps";

import { TriggerPriceInput } from "./TriggerPriceInput";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray) => strings.join(""),
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
    i18n: {
      _: (message: string | { id?: string; message?: string }) =>
        typeof message === "string" ? message : (message.message ?? message.id ?? ""),
    },
  }),
}));
vi.mock("../../OrderNumField", () => ({
  OrderNumField: (props: { testID?: string; invalid?: boolean; value?: string }) =>
    createElement("OrderNumField", props),
}));

const mocks = vi.hoisted(() => ({
  fields: { side: "buy" as const, triggerPrice: "" },
  buyFeedback: new Map<OrderDraftIssueField, OrderDraftIssue>(),
  sellFeedback: new Map<OrderDraftIssueField, OrderDraftIssue>(),
  dispatch: vi.fn(),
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

const MISSING_TRIGGER: OrderDraftIssue = { code: "missingTrigger", field: "triggerPrice" };
const INVALID_TRIGGER: OrderDraftIssue = { code: "invalidTrigger", field: "triggerPrice" };
const WRONG_SIDE: OrderDraftIssue = {
  code: "invalidTriggerDirection",
  field: "triggerPrice",
  params: { requirement: "stopBuyAboveMark" },
};

function feedbackOf(issue: OrderDraftIssue): Map<OrderDraftIssueField, OrderDraftIssue> {
  return new Map([["triggerPrice", issue]]);
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("TriggerPriceInput", () => {
  beforeEach(() => {
    mocks.fields = { side: "buy", triggerPrice: "" };
    mocks.buyFeedback = new Map();
    mocks.sellFeedback = new Map();
    mocks.dispatch.mockReset();
  });

  it("字段反馈为空（空触发价在提交尝试前被内核门控）时不画红框", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => renderer.render(<TriggerPriceInput market={{} as PerpMarket} />));

    expect(getByTestId(renderer.container, "order-trigger-price-input").props.invalid).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("字段反馈带 tick 非法 / 方向反了就红（含尝试后的空触发价）", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });

    mocks.fields = { side: "buy", triggerPrice: "88000.123456" };
    mocks.buyFeedback = feedbackOf(INVALID_TRIGGER);
    await act(async () => renderer.render(<TriggerPriceInput market={{} as PerpMarket} />));
    expect(getByTestId(renderer.container, "order-trigger-price-input").props.invalid).toBe(true);

    mocks.fields = { side: "buy", triggerPrice: "87000" };
    mocks.buyFeedback = feedbackOf(WRONG_SIDE);
    await act(async () => renderer.render(<TriggerPriceInput market={{} as PerpMarket} />));
    expect(getByTestId(renderer.container, "order-trigger-price-input").props.invalid).toBe(true);

    // 点过下单后空触发价也亮红：门控归内核，壳不再按值是否为空自己挡。
    mocks.fields = { side: "buy", triggerPrice: "" };
    mocks.buyFeedback = feedbackOf(MISSING_TRIGGER);
    await act(async () => renderer.render(<TriggerPriceInput market={{} as PerpMarket} />));
    expect(getByTestId(renderer.container, "order-trigger-price-input").props.invalid).toBe(true);

    await act(async () => renderer.unmount());
  });
});

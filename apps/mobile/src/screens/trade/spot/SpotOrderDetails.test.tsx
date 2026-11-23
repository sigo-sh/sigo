import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SpotMarket, SpotOrderTicketController } from "@sigla/spot";

import { SpotOrderDetails } from "./SpotOrderDetails";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
}));
vi.mock("@lingui/react", () => ({
  // macro 编译后的 <Trans> 只带 message + values：按占位符回填出英文原文。
  Trans: ({ message, values }: { message?: string; values?: Record<string, unknown> }) =>
    (message ?? "").replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../OrderNumField", () => ({
  OrderNumField: (props: { testID?: string; value: string; onChange: (value: string) => void }) =>
    createElement("OrderNumField", props),
}));
// Chase 专属件拖着图标字体，与 TWAP 无关，一并桩掉。
vi.mock("../ChaseDistanceField", () => ({ ChaseDistanceField: () => null }));
vi.mock("../ChasePriceRow", () => ({ ChasePriceRow: () => null }));
vi.mock("../TicketRows", () => ({ TICKET_DASH: "--" }));
vi.mock("../CheckRow", () => ({
  CheckRow: (props: { testID?: string; on: boolean; label: string; onToggle: () => void }) =>
    createElement("CheckRow", props),
}));

const mocks = vi.hoisted(() => ({
  fields: {
    side: "buy",
    orderType: "twap",
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
  },
  dispatch: vi.fn(),
}));

vi.mock("../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () =>
    ({
      display: {
        getSnapshot: () => ({
          fields: mocks.fields,
          buy: { feedback: new Map() },
          sell: { feedback: new Map() },
        }),
        subscribe: () => () => undefined,
      },
      dispatch: mocks.dispatch,
    }) as unknown as SpotOrderTicketController,
  useSpotChaseBoundary: () => null,
}));

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("SpotOrderDetails —— TWAP", () => {
  beforeEach(() => mocks.dispatch.mockReset());

  it("与 perps 同一个时长组件：天 / 时 / 分三格，默认 30 分钟，区间取 kernel 5m–7d", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderDetails market={{} as unknown as SpotMarket} />),
    );

    expect(getByTestId(renderer.container, "twap-duration-days").props.value).toBe("");
    expect(getByTestId(renderer.container, "twap-duration-hours").props.value).toBe("");
    expect(getByTestId(renderer.container, "twap-duration-minutes").props.value).toBe("30");
    expect(
      renderer.container.queryAll((element) => element.type === "Text")[0]?.children.join(""),
    ).toBe("Runtime (5m–7d)");

    await act(async () => {
      getByTestId(renderer.container, "twap-duration-days").props.onChange("7");
    });
    expect(mocks.dispatch).toHaveBeenLastCalledWith({
      type: "editTwapSchedule",
      patch: { twapRunningDays: "7" },
    });

    await act(async () => renderer.unmount());
  });

  it("补上与 perps 同一件的 Randomize 开关，切换写回草稿", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderDetails market={{} as unknown as SpotMarket} />),
    );

    const randomize = getByTestId(renderer.container, "spot-twap-randomize");
    expect(randomize.props.on).toBe(false);
    expect(randomize.props.label).toBe("Randomize sub-order size");

    await act(async () => {
      randomize.props.onToggle();
    });
    expect(mocks.dispatch).toHaveBeenLastCalledWith({
      type: "editTwapSchedule",
      patch: { twapRandomize: true },
    });

    await act(async () => renderer.unmount());
  });

  // SIGLA-907：焦点离开三格组 ⇒ 现货票据收到 carryTwapRunningTime。
  it("焦点离开时长组时进位写回现货草稿", async () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<SpotOrderDetails market={{} as unknown as SpotMarket} />),
    );

    const minutes = getByTestId(renderer.container, "twap-duration-minutes");
    minutes.props.onFocus();
    minutes.props.onBlur();
    frames.splice(0).forEach((callback) => callback());

    expect(mocks.dispatch).toHaveBeenLastCalledWith({ type: "carryTwapRunningTime" });

    await act(async () => renderer.unmount());
    vi.unstubAllGlobals();
  });
});

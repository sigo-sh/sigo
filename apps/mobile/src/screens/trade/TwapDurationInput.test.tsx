import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TwapDurationInput } from "./TwapDurationInput";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("./OrderNumField", () => ({
  OrderNumField: (props: { testID?: string; value: string; onChange: (value: string) => void }) =>
    createElement("OrderNumField", props),
}));

// 下一帧检查：手动冲刷，精确控制「失焦 → 新格聚焦 → 下一帧」的时序。
const frames: Array<() => void> = [];
vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
vi.stubGlobal("cancelAnimationFrame", (id: number) => {
  frames[id - 1] = () => undefined;
});
afterAll(() => vi.unstubAllGlobals());
const flushFrame = () => frames.splice(0).forEach((callback) => callback());

const onChange = vi.fn();
const onCarry = vi.fn();
const EMPTY = { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "" };

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("TwapDurationInput", () => {
  beforeEach(() => {
    onChange.mockReset();
    onCarry.mockReset();
    frames.length = 0;
  });

  it("提供 Days / Hours / Minutes 三格并按草稿字段名原样回报 patch", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<TwapDurationInput value={EMPTY} onChange={onChange} onCarry={onCarry} />),
    );

    const days = getByTestId(renderer.container, "twap-duration-days");
    const hours = getByTestId(renderer.container, "twap-duration-hours");
    const minutes = getByTestId(renderer.container, "twap-duration-minutes");

    await act(async () => {
      days.props.onChange("0");
      hours.props.onChange("0");
      minutes.props.onChange("90");
    });

    expect(onChange.mock.calls).toEqual([
      [{ twapRunningDays: "0" }],
      [{ twapRunningHours: "0" }],
      [{ twapRunningMinutes: "90" }],
    ]);

    await act(async () => renderer.unmount());
  });

  // SIGLA-908：非法时长整组标红（三格同时 invalid），合法时三格都不标红。
  it.each([
    [true, [true, true, true]],
    [false, [false, false, false]],
  ])("invalid=%s ⇒ 三格 invalid 态一致", async (invalid, expected) => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <TwapDurationInput value={EMPTY} onChange={onChange} onCarry={onCarry} invalid={invalid} />,
      ),
    );

    expect(
      ["twap-duration-days", "twap-duration-hours", "twap-duration-minutes"].map(
        (testID) => getByTestId(renderer.container, testID).props.invalid,
      ),
    ).toEqual(expected);

    await act(async () => renderer.unmount());
  });

  // SIGLA-907：组级失焦进位——焦点离开三格组才进位，组内切焦原样保留。
  it("组内切焦不进位；焦点离开整组后下一帧进位一次", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<TwapDurationInput value={EMPTY} onChange={onChange} onCarry={onCarry} />),
    );
    const minutes = getByTestId(renderer.container, "twap-duration-minutes");
    const hours = getByTestId(renderer.container, "twap-duration-hours");

    // minutes → hours：旧格 blur 先到、新格 focus 随后，下一帧检查时焦点仍在组内
    minutes.props.onFocus();
    minutes.props.onBlur();
    hours.props.onFocus();
    flushFrame();
    expect(onCarry).not.toHaveBeenCalled();

    // hours → 组外（收键盘 / 点别处）
    hours.props.onBlur();
    expect(onCarry).not.toHaveBeenCalled();
    flushFrame();
    expect(onCarry).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });

  it("新格 focus 先于旧格 blur 到达（乱序）也不误判离组", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<TwapDurationInput value={EMPTY} onChange={onChange} onCarry={onCarry} />),
    );
    const minutes = getByTestId(renderer.container, "twap-duration-minutes");
    const hours = getByTestId(renderer.container, "twap-duration-hours");

    minutes.props.onFocus();
    hours.props.onFocus();
    minutes.props.onBlur();
    flushFrame();
    expect(onCarry).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("失焦后未到下一帧即卸载：不再补发进位", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<TwapDurationInput value={EMPTY} onChange={onChange} onCarry={onCarry} />),
    );
    const minutes = getByTestId(renderer.container, "twap-duration-minutes");

    minutes.props.onFocus();
    minutes.props.onBlur();
    await act(async () => renderer.unmount());
    flushFrame();
    expect(onCarry).not.toHaveBeenCalled();
  });
});

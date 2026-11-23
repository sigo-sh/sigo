// SIGLA-868：± 步进边界(1/maxLeverage 处禁用) + 数字框失焦才提交(键入期不夹范围，避免半路打字被拉回)。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { LeverageStepper } from "./LeverageStepper";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View", Pressable: "Pressable" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/foundation/radius")),
  Input: "Input",
}));

function findOne(container: TestInstance, type: string, predicate?: (e: TestInstance) => boolean) {
  const matches = container.queryAll((e) => e.type === type && (predicate?.(e) ?? true));
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("LeverageStepper", () => {
  it("leverage=1 时 − 键禁用，+ 键可按", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={1} maxLeverage={25} onChange={onChange} />),
    );

    const pressables = renderer.container.queryAll((e) => e.type === "Pressable");
    expect(pressables[0]?.props.disabled).toBe(true);
    expect(pressables[1]?.props.disabled).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("leverage=maxLeverage 时 + 键禁用", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={25} maxLeverage={25} onChange={onChange} />),
    );

    const pressables = renderer.container.queryAll((e) => e.type === "Pressable");
    expect(pressables[0]?.props.disabled).toBe(false);
    expect(pressables[1]?.props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("+/− 各步进 1 并夹在 [1, maxLeverage]", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={10} maxLeverage={25} onChange={onChange} />),
    );

    const [minus, plus] = renderer.container.queryAll((e) => e.type === "Pressable");
    await act(async () => minus?.props.onPress());
    expect(onChange).toHaveBeenLastCalledWith(9);
    await act(async () => plus?.props.onPress());
    expect(onChange).toHaveBeenLastCalledWith(11);
    await act(async () => renderer.unmount());
  });

  it("键入期不夹范围，失焦才提交并夹到 [1, maxLeverage]", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={10} maxLeverage={25} onChange={onChange} />),
    );

    const input = findOne(renderer.container, "Input");
    await act(async () => input.props.onFocus());
    await act(async () => input.props.onChangeText("99"));
    // 键入期不提交、不夹范围——半路打字不该被强行拉回已提交值。
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => input.props.onBlur());

    expect(onChange).toHaveBeenCalledWith(25);
    await act(async () => renderer.unmount());
  });

  it("键入未失焦时点 ± 以 draft 为准而非过期的 leverage prop，并把 draft 清空防重复提交", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={10} maxLeverage={25} onChange={onChange} />),
    );

    const input = findOne(renderer.container, "Input");
    const [, plus] = renderer.container.queryAll((e) => e.type === "Pressable");
    await act(async () => input.props.onFocus());
    await act(async () => input.props.onChangeText("5"));
    // 此刻 leverage prop 仍是 10（onChange 还没被调用过）；+ 键应以 draft "5" 为基数步进到 6，
    // 而不是把过期的 10 步成 11。
    await act(async () => plus?.props.onPress());
    expect(onChange).toHaveBeenCalledWith(6);

    // 稍后才真正落地的 onBlur 不该再拿旧 draft 补一次 onChange——两次写会互相打架。
    onChange.mockClear();
    await act(async () => input.props.onBlur());
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("非数字字符被清洗，空输入失焦时维持原杠杆", async () => {
    const onChange = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(<LeverageStepper leverage={10} maxLeverage={25} onChange={onChange} />),
    );

    const input = findOne(renderer.container, "Input");
    await act(async () => input.props.onFocus());
    await act(async () => input.props.onChangeText("abc"));
    await act(async () => input.props.onBlur());

    expect(onChange).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

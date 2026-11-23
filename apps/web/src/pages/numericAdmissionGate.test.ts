// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useAmountAdmissionGate, useSilentDecimalGate } from "./numericAdmissionGate";

describe("useAmountAdmissionGate", () => {
  it("逐键清洗后再限精度，合法千分位块插入去逗号", () => {
    const { result } = renderHook(() => useAmountAdmissionGate(2, "Invalid value"));
    const accept = vi.fn();
    act(() => result.current.guardChange("1", "1e", accept));
    expect(accept).toHaveBeenLastCalledWith("1");
    act(() => result.current.guardChange("1.2", "1.2.", accept));
    expect(accept).toHaveBeenLastCalledWith("1.2");
    act(() => result.current.guardChange("", "1,000.50", accept));
    expect(accept).toHaveBeenLastCalledWith("1000.50");
  });

  it("不合法块插入与超位整次拒收，连续拒绝仍产生不同播报", () => {
    const { result } = renderHook(() => useAmountAdmissionGate(2, "Invalid value"));
    const accept = vi.fn();
    act(() => result.current.guardChange("12", " 12 ", accept));
    const first = result.current.announcement;
    expect(first).toContain("Invalid value");
    act(() => result.current.guardChange("1.12", "1.123", accept));
    expect(result.current.announcement).toContain("Invalid value");
    expect(result.current.announcement).not.toBe(first);
    expect(accept).not.toHaveBeenCalled();
  });

  it("原生 paste 提示即使单字符插入也走块闸", () => {
    const { result } = renderHook(() => useAmountAdmissionGate(2, "Invalid value"));
    const accept = vi.fn();
    act(() =>
      result.current.guardChange("1", "1e", accept, { inputType: "insertFromPaste", data: "e" }),
    );
    expect(accept).not.toHaveBeenCalled();
    expect(result.current.announcement).toContain("Invalid value");
  });
});

it("保留既有精度单轴消费者契约", () => {
  const { result } = renderHook(() => useSilentDecimalGate(6, "Invalid value"));
  const accept = vi.fn();
  act(() => result.current.guardChange("1.123456", accept));
  expect(accept).toHaveBeenCalledWith("1.123456");
  act(() => result.current.guardChange("1.1234567", accept));
  expect(accept).toHaveBeenCalledTimes(1);
  expect(result.current.announcement).toContain("Invalid value");
});

function setupGate(decimals: number, invalidMessage = "Invalid value") {
  const hook = renderHook(() => useAmountAdmissionGate(decimals, invalidMessage));
  let current = "";
  const accept = (value: string) => {
    current = value;
  };
  const type = (next: string) => {
    act(() => {
      hook.result.current.guardChange(current, next, accept);
    });
  };
  return {
    type,
    value: () => current,
    announcement: () => hook.result.current.announcement,
  };
}

describe("useAmountAdmissionGate", () => {
  it('单键格式过滤：abc → ""，-5 → 5，1..2 → 1.2', () => {
    const gate = setupGate(8);
    for (const ch of "abc") gate.type(gate.value() + ch);
    expect(gate.value()).toBe("");

    for (const ch of "-5") gate.type(gate.value() + ch);
    expect(gate.value()).toBe("5");

    const gate2 = setupGate(8);
    for (const ch of "1..2") gate2.type(gate2.value() + ch);
    expect(gate2.value()).toBe("1.2");
  });

  it("块插入（粘贴）：去千分位逗号后合法整块接纳，夹杂空格 / 字母整块拒收", () => {
    const gate = setupGate(8);
    gate.type("1,000");
    expect(gate.value()).toBe("1000");

    gate.type(" 12 ");
    expect(gate.value()).toBe("1000");

    gate.type("12abc");
    expect(gate.value()).toBe("1000");
  });

  it("超位小数整次编辑否决（不截断），精度在限内正常接纳", () => {
    const gate = setupGate(2);
    for (const ch of "11.15") gate.type(gate.value() + ch);
    expect(gate.value()).toBe("11.15");

    gate.type(gate.value() + "8");
    expect(gate.value()).toBe("11.15");
  });

  it("拒绝时 sr-only 播报随 seq 奇偶切换零宽空格以逼读屏重播；接纳时不播报", () => {
    const gate = setupGate(2, "Invalid value");
    expect(gate.announcement()).toBe("");

    gate.type("11.15");
    expect(gate.announcement()).toBe("");

    gate.type("11.158");
    const first = gate.announcement();
    expect(first.startsWith("Invalid value")).toBe(true);

    gate.type("11.159");
    const second = gate.announcement();
    expect(second.startsWith("Invalid value")).toBe(true);
    expect(second).not.toBe(first);
  });
});

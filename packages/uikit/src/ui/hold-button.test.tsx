// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HoldButton } from "./hold-button";

function setup(progress = 0) {
  const onHoldStart = vi.fn();
  const onHoldEnd = vi.fn();
  render(
    <HoldButton progress={progress} onHoldStart={onHoldStart} onHoldEnd={onHoldEnd}>
      Hold me
    </HoldButton>,
  );
  return { button: screen.getByRole("button", { name: "Hold me" }), onHoldStart, onHoldEnd };
}

describe("HoldButton", () => {
  it("主键按下开始，松手 / 离开 / 取消 / 失焦结束", () => {
    const { button, onHoldStart, onHoldEnd } = setup();

    fireEvent.pointerDown(button, { button: 0 });
    expect(onHoldStart).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(button);
    fireEvent.pointerLeave(button);
    fireEvent.pointerCancel(button);
    fireEvent.blur(button);
    expect(onHoldEnd).toHaveBeenCalledTimes(4);
  });

  it("非主键（右键）不开始", () => {
    const { button, onHoldStart } = setup();
    fireEvent.pointerDown(button, { button: 2 });
    expect(onHoldStart).not.toHaveBeenCalled();
  });

  it("键盘 Space / Enter 按下开始、抬起结束；其它键忽略", () => {
    const { button, onHoldStart, onHoldEnd } = setup();

    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyUp(button, { key: " " });
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyUp(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: "a" });
    fireEvent.keyUp(button, { key: "a" });
    expect(onHoldStart).toHaveBeenCalledTimes(2);
    expect(onHoldEnd).toHaveBeenCalledTimes(2);
  });

  it("进度以填充层宽度可见，并通过 data-progress 暴露", () => {
    const { button } = setup(0.5);
    expect(button.getAttribute("data-progress")).toBe("0.5");
    const fill = button.querySelector<HTMLElement>("[data-slot='hold-button-progress']");
    expect(fill?.style.transform).toBe("scaleX(0.5)");
  });
});

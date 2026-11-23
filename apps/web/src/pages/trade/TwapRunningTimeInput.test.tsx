// @vitest-environment jsdom
import { useState } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TwapRunningTimeInput } from "./TwapRunningTimeInput";

i18n.load("en-US", {});
i18n.activate("en-US");

const EMPTY_DRAFT = { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "" };

function renderUncontrolled(onChange = vi.fn()) {
  render(
    <I18nProvider i18n={i18n}>
      <TwapRunningTimeInput value={EMPTY_DRAFT} onChange={onChange} onCarry={vi.fn()} />
    </I18nProvider>,
  );
  return { onChange, hours: screen.getByTestId<HTMLInputElement>("twap-hours-input") };
}

describe("TwapRunningTimeInput —— 仅整数闸（SIGLA-1314）", () => {
  it("粘贴 1.5（合法十进制但带小数点）整块拒收，值不变", () => {
    const { onChange, hours } = renderUncontrolled();
    fireEvent.input(hours, {
      target: { value: "1.5" },
      inputType: "insertFromPaste",
      data: "1.5",
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("粘贴 12abc 整块拒收，值不变", () => {
    const { onChange, hours } = renderUncontrolled();
    fireEvent.input(hours, {
      target: { value: "12abc" },
      inputType: "insertFromPaste",
      data: "12abc",
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("粘贴纯整数 12 接纳", () => {
    const { onChange, hours } = renderUncontrolled();
    fireEvent.input(hours, { target: { value: "12" }, inputType: "insertFromPaste", data: "12" });
    expect(onChange).toHaveBeenCalledWith({ twapRunningHours: "12" });
  });

  it("逐键 1 . 5 得到 15（小数点逐键被忽略，不剥成分隔残留）", () => {
    function Controlled() {
      const [value, setValue] = useState(EMPTY_DRAFT);
      return (
        <I18nProvider i18n={i18n}>
          <TwapRunningTimeInput
            value={value}
            onChange={(patch) => setValue((prev) => ({ ...prev, ...patch }))}
            onCarry={vi.fn()}
          />
        </I18nProvider>
      );
    }
    render(<Controlled />);
    const hours = screen.getByTestId<HTMLInputElement>("twap-hours-input");
    for (const key of ["1", ".", "5"]) {
      fireEvent.input(hours, {
        target: { value: hours.value + key },
        inputType: "insertText",
        data: key,
      });
    }
    expect(hours.value).toBe("15");
  });
});

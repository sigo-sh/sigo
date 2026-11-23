// @vitest-environment jsdom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { rejectEdit } from "../lib/number-input";
import { NumberField } from "./number-field";

describe("NumberField 编辑接纳反馈 —— SIGLA-68", () => {
  it("否决非法编辑时保留受控值，并关联可访问错误", () => {
    const onChange = vi.fn((next: string) =>
      next.length <= 6 ? undefined : rejectEdit("Size supports up to 4 decimal places"),
    );
    render(<NumberField label="Size" value="0.1234" onChange={onChange} />);

    const input = screen.getByRole("textbox", { name: "Size" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "0.12345" } });

    // 否决不改受控值——调用方没有 setState，字段照旧显示上一个合法值。
    expect((input as HTMLInputElement).value).toBe("0.1234");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const error = screen.getByRole("alert");
    expect(error.textContent).toBe("Size supports up to 4 decimal places");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
  });

  it("否决未带文案时静默：无可见错误 / 无 aria-invalid，仅 sr-only 播报兜底文案（ADR-0140 决策 3）", () => {
    render(<NumberField label="Size" value="1" onChange={() => rejectEdit()} />);

    const input = screen.getByRole("textbox", { name: "Size" });
    fireEvent.change(input, { target: { value: "12" } });

    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Invalid value");
  });

  it("外部 assessment 错误同样通过字段语义呈现", () => {
    render(<NumberField label="Price" value="1880.12" onChange={vi.fn()} error="Invalid price" />);

    const input = screen.getByRole("textbox", { name: "Price" });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Invalid price");
  });

  it("allowNegative 保留前导负号", () => {
    const onChange = vi.fn();
    render(<NumberField label="Skew" value="" onChange={onChange} allowNegative />);

    fireEvent.change(screen.getByRole("textbox", { name: "Skew" }), { target: { value: "-1.5" } });

    expect(onChange).toHaveBeenCalledWith("-1.5");
  });

  describe.each(["permissive", "strict-decimal"] as const)(
    "多字符插入整块闸 —— SIGLA-1096（parse=%s）",
    (parse) => {
      const setup = () => {
        const onChange = vi.fn();
        render(<NumberField label="Size" value="" onChange={onChange} parse={parse} />);
        return { onChange, input: screen.getByRole<HTMLInputElement>("textbox", { name: "Size" }) };
      };

      it.each(["0.5abc", "12abc", "  5"])(
        "粘贴（insertFromPaste）%j 整块拒收，仅 sr-only 播报",
        (text) => {
          const { onChange, input } = setup();
          // Chrome 的 <input> 粘贴不带 data，闸靠新旧值 diff 取插入块
          fireEvent.input(input, {
            target: { value: text },
            inputType: "insertFromPaste",
            data: null,
          });

          expect(onChange).not.toHaveBeenCalled();
          expect(input.value).toBe("");
          expect(screen.getByRole("status").textContent).toContain("Invalid value");
        },
      );

      it.each(["0.5abc", "12abc", "  5"])(
        "多字符 insertText %j（CDP / 拖放同类）整块拒收",
        (text) => {
          const { onChange, input } = setup();
          fireEvent.input(input, { target: { value: text }, inputType: "insertText", data: text });

          expect(onChange).not.toHaveBeenCalled();
          expect(input.value).toBe("");
        },
      );

      it("粘贴 1,000 剥千分位后接纳", () => {
        const { onChange, input } = setup();
        fireEvent.input(input, {
          target: { value: "1,000" },
          inputType: "insertFromPaste",
          data: null,
        });

        expect(onChange).toHaveBeenCalledWith("1000");
      });

      it("逐键 1e3 仍按字清洗为 13", () => {
        const onChange = vi.fn();
        function Controlled() {
          const [value, setValue] = useState("");
          return (
            <NumberField
              label="Size"
              value={value}
              parse={parse}
              onChange={(next) => {
                onChange(next);
                setValue(next);
              }}
            />
          );
        }
        render(<Controlled />);
        const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size" });
        for (const key of ["1", "e", "3"]) {
          fireEvent.input(input, {
            target: { value: input.value + key },
            inputType: "insertText",
            data: key,
          });
        }

        expect(input.value).toBe("13");
      });
    },
  );

  it("按需规范前导零为标准十进制", () => {
    const onChange = vi.fn();
    render(<NumberField label="Size" value="" onChange={onChange} parse="strict-decimal" />);

    fireEvent.change(screen.getByRole("textbox", { name: "Size" }), { target: { value: "00.5" } });

    expect(onChange).toHaveBeenCalledWith("0.5");
  });
});

describe("NumberField 井的样式契约", () => {
  it("常驻描边 + 聚焦换边色 + 错误边压过聚焦边", () => {
    const { container } = render(
      <NumberField label="Price" value="1" onChange={vi.fn()} error="bad" />,
    );
    const shell = container.querySelector("[data-invalid='true']:not([role])");

    // 描边凹井：常驻 border + 井底走 --input-well 三槽（别退回 --secondary/--input/--ring，
    // 那三个槽与稿逐个差一档）；错误态的 border 同时覆盖聚焦态，否则聚焦时红边被吃掉。
    expect(shell?.className).toContain("border-input-well-edge");
    expect(shell?.className).toContain("bg-fill-2");
    expect(shell?.className).toContain("focus-within:border-input-well-edge-focus");
    expect(shell?.className).toContain("data-[invalid=true]:focus-within:border-destructive");
  });
});

describe("NumberField 浮动标签井（layout=floating，稿 PCField）", () => {
  it("空且未聚焦时 label 居中、占位符隐藏；聚焦或有值时 label 上浮、占位符露出", () => {
    const { rerender } = render(
      <NumberField
        layout="floating"
        label="Price"
        placeholder="0.00"
        value=""
        onChange={vi.fn()}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Price" });
    const label = screen.getByText("Price");

    // 填充井：无描边、48 高，聚焦提亮一档
    const shell = input.closest("[data-slot='field'] > div");
    expect(shell?.className).toContain("bg-fill-2");
    expect(shell?.className).toContain("focus-within:bg-fill");
    expect(shell?.className).not.toContain("border-input-well-edge");
    expect(shell?.className).toContain("h-12");

    expect(label.className).toContain("-translate-y-1/2");
    expect(label.className).not.toContain("scale-[0.9167]");
    expect(input.className).toContain("placeholder:text-transparent");

    fireEvent.focus(input);
    expect(label.className).toContain("scale-[0.9167]");
    expect(input.className).not.toContain("placeholder:text-transparent");

    fireEvent.blur(input);
    expect(label.className).not.toContain("scale-[0.9167]");

    rerender(
      <NumberField
        layout="floating"
        label="Price"
        placeholder="0.00"
        value="1"
        onChange={vi.fn()}
      />,
    );
    expect(label.className).toContain("scale-[0.9167]");
  });

  it("标题 + 值行整块是 label（点标题 / 空白原生聚焦输入框），读屏名仍取标题", () => {
    render(<NumberField layout="floating" label="Size" value="" onChange={vi.fn()} />);
    // 读屏名来自 label 文本
    const input = screen.getByRole("textbox", { name: "Size" });
    const block = input.closest("label");

    // jsdom 不做 label 激活后的聚焦，这里只锁结构：label 包住 input 且 for 指向它，浏览器据此整块聚焦
    expect(block?.getAttribute("for")).toBe(input.id);
    expect(block?.contains(screen.getByText("Size"))).toBe(true);
  });
});

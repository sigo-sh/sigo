// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { EditableCell } from "./EditableCell";

// ETH szDecimals=4 ⇒ 价格最多 2 位小数；size 最多 4 位小数
const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function renderEditing(accepts: (raw: string) => boolean, initial = "2692.6") {
  const onSubmit = vi.fn();
  render(
    <EditableCell
      value="2692.6"
      editInitial={initial}
      editable
      editing
      pending={false}
      testId="order-px"
      accepts={accepts}
      onEdit={() => undefined}
      onSubmit={onSubmit}
      onCancel={() => undefined}
    />,
  );
  const input = screen.getByTestId("order-px-input") as HTMLInputElement;
  return { input, onSubmit };
}

function type(input: HTMLInputElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

afterEach(cleanup);

describe("EditableCell 键入期接纳门", () => {
  it("价格：2692.6 接纳、2692.65 / 非数字 / 负号 / 科学计数法回滚到上一个合法串", () => {
    const { input } = renderEditing((raw) => eth.acceptsPriceInput(raw), "");
    type(input, "2692.6");
    expect(input.value).toBe("2692.6");
    for (const invalid of ["2692.65", "abc", "-1", "1e3", "2692.6.1"]) {
      type(input, invalid);
      expect(input.value).toBe("2692.6");
    }
  });

  it("空串 / 点 / 合法前缀放行；整串粘贴非法值回滚", () => {
    const { input } = renderEditing((raw) => eth.acceptsPriceInput(raw), "100");
    type(input, "");
    expect(input.value).toBe("");
    type(input, ".");
    expect(input.value).toBe(".");
    type(input, "abc12.5xyz");
    expect(input.value).toBe(".");
  });

  it("size 门：第 5 位小数被拒", () => {
    const { input } = renderEditing((raw) => eth.acceptsSizeInput(raw), "");
    type(input, "0.1234");
    expect(input.value).toBe("0.1234");
    type(input, "0.12345");
    expect(input.value).toBe("0.1234");
  });

  it("accepts 恒真 → 不拦；Enter 提交读到的是门后的值", () => {
    const { input, onSubmit } = renderEditing(() => true, "");
    type(input, "abc");
    expect(input.value).toBe("abc");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("abc");
  });
});

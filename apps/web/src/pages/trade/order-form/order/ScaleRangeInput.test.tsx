// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { ScaleRangeInput } from "./ScaleRangeInput";

beforeEach(() => {
  seedOrderDraft();
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("ScaleRangeInput", () => {
  it("区间与子单数错误随输入从空态显示，并在清空后隐藏", () => {
    render(
      <ScaleRangeInput
        rangeError="Enter positive prices with valid tick precision"
        ordersError="Order count must be at least 2"
      />,
    );

    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "End Price" }), {
      target: { value: "50000" },
    });
    expect(screen.getByRole("alert").textContent).toContain("positive prices");

    fireEvent.change(screen.getByRole("textbox", { name: "Total Orders" }), {
      target: { value: "1" },
    });
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Enter positive prices with valid tick precision",
      "Order count must be at least 2",
    ]);

    fireEvent.change(screen.getByRole("textbox", { name: "End Price" }), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Total Orders" }), {
      target: { value: "" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Size Skew 逐键拒绝负号，并继续接纳正数小数", async () => {
    const user = userEvent.setup();
    seedOrderDraft({ scaleSizeSkew: "" });
    render(<ScaleRangeInput />);

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size Skew" });
    await user.type(input, "-");
    expect(input.value).toBe("");
    expect(orderDraftTestDriver.read().scaleSizeSkew).toBe("");

    await user.type(input, "1.25");
    expect(input.value).toBe("1.25");
    expect(orderDraftTestDriver.read().scaleSizeSkew).toBe("1.25");
  });

  it("Start/End Price 聚焦和失焦都保留未分组的用户输入", () => {
    seedOrderDraft({ scaleStartPrice: "1700", scaleEndPrice: "2000" });
    render(<ScaleRangeInput />);

    const start = screen.getByTestId<HTMLInputElement>("scale-start-input");
    const end = screen.getByTestId<HTMLInputElement>("scale-end-input");
    expect(start.value).toBe("1700");
    expect(end.value).toBe("2000");
    fireEvent.focus(start);
    fireEvent.blur(start);
    fireEvent.focus(end);
    fireEvent.blur(end);
    expect(start.value).toBe("1700");
    expect(end.value).toBe("2000");
  });
});

// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderDraftTestDriver, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket } from "../PerpsOrderTicketContext.fixture";
import { OrderBasisInput } from "./OrderBasisInput";
import { PriceInput } from "./PriceInput";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const sizeContext = { market, leverage: 20, marginMode: "cross" as const };
const render = (ui: ReactElement) => renderWithPerpsOrderTicket(ui, { market, input: sizeContext });

beforeEach(() => {
  seedOrderDraft();
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

/** 精度轴拒绝的唯一反馈通道：贴 input 最近 Field 内的 sr-only `role="status"` 播报（ADR-0140 决策 3）。 */
function fieldAnnouncement(input: HTMLElement): string {
  const field = input.closest('[data-slot="field"]') as HTMLElement;
  return within(field).getByRole("status").textContent ?? "";
}

describe("perps order precision feedback — SIGLA-68 / SIGLA-193 / SIGLA-806", () => {
  it("价格输入聚焦、光标编辑、逐字删除和失焦都不做分组重写", async () => {
    const user = userEvent.setup();
    seedOrderDraft({ price: "2000" });
    render(<PriceInput market={market} />);

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price (USDC)" });
    expect(input.value).toBe("2000");
    await user.click(input);
    expect(input.value).toBe("2000");
    input.setSelectionRange(1, 1);
    await user.keyboard("1");
    expect(input.value).toBe("21000");
    await user.keyboard("{Backspace}");
    expect(input.value).toBe("2000");
    fireEvent.blur(input);
    expect(input.value).toBe("2000");
  });

  it("数量输入失焦展示保持提交语义，不补尾随零", () => {
    seedOrderDraft({ orderBasis: "size", sizeInput: "0.1" });
    render(<OrderBasisInput market={market} />);

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size" });
    fireEvent.focus(input);
    fireEvent.blur(input);

    expect(input.value).toBe("0.1");
  });

  it("价格非法按键静默拒绝：值不变、无可见错误，仅 sr-only 播报", async () => {
    const user = userEvent.setup();
    seedOrderDraft({ price: "1912.3" });
    render(<PriceInput market={market} />);

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price (USDC)" });
    await user.type(input, "4");

    expect(orderDraftTestDriver.read().price).toBe("1912.3");
    expect(input.value).toBe("1912.3");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fieldAnnouncement(input)).not.toBe("");
  });

  it("ETH 数量超精度编辑静默拒绝：保留最后合法 draft，无可见错误", () => {
    seedOrderDraft({ orderBasis: "size", sizeInput: "1.2345" });
    render(<OrderBasisInput market={market} />);

    const input = screen.getByTestId<HTMLInputElement>("size-input");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1.23456" } });

    expect(orderDraftTestDriver.read().sizeInput).toBe("1.2345");
    expect(input.value).toBe("1.2345");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fieldAnnouncement(input)).not.toBe("");

    fireEvent.change(input, { target: { value: "1.234" } });
    expect(orderDraftTestDriver.read().sizeInput).toBe("1.234");
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("SOL 真键盘超精度输入停在 2 位小数，不演变成剩余字符，且无可见错误", async () => {
    const user = userEvent.setup();
    const solMarket = new PerpMarket({
      coin: "SOL",
      assetIndex: 5,
      szDecimals: 2,
      maxLeverage: 20,
      onlyIsolated: false,
      isDelisted: false,
    });
    renderWithPerpsOrderTicket(<OrderBasisInput market={solMarket} />, {
      market: solMarket,
      input: { leverage: 10, marginMode: "cross" },
    });

    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size" });
    await user.type(input, "1.234567");

    expect(input.value).toBe("1.23");
    expect(orderDraftTestDriver.read().sizeInput).toBe("1.23");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fieldAnnouncement(input)).not.toBe("");
  });

  it("Size 多字符插入夹杂非数字整块拒收（粘贴 / insertText），逗号与前导零仍规范化 —— SIGLA-1096", async () => {
    const user = userEvent.setup();
    render(<OrderBasisInput market={market} />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size" });

    await user.click(input);
    await user.paste("0.5abc");
    expect(input.value).toBe("");
    expect(orderDraftTestDriver.read().sizeInput).toBe("");

    fireEvent.input(input, {
      target: { value: "0.5abc" },
      inputType: "insertText",
      data: "0.5abc",
    });
    expect(orderDraftTestDriver.read().sizeInput).toBe("");

    await user.paste("1,000");
    expect(orderDraftTestDriver.read().sizeInput).toBe("1000");

    fireEvent.change(input, { target: { value: "00.5" } });
    expect(orderDraftTestDriver.read().sizeInput).toBe("0.5");

    await user.paste("2abc");
    expect(orderDraftTestDriver.read().sizeInput).toBe("0.5");
  });

  it("Limit Price 多字符插入夹杂非数字整块拒收（粘贴 / insertText）—— SIGLA-1096", async () => {
    const user = userEvent.setup();
    render(<PriceInput market={market} />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Price (USDC)" });

    await user.click(input);
    await user.paste("12abc");
    expect(input.value).toBe("");
    expect(orderDraftTestDriver.read().price).toBe("");

    fireEvent.input(input, { target: { value: "  5" }, inputType: "insertText", data: "  5" });
    expect(orderDraftTestDriver.read().price).toBe("");
    expect(fieldAnnouncement(input)).not.toBe("");

    await user.paste("1,000");
    expect(orderDraftTestDriver.read().price).toBe("1000");
  });
});

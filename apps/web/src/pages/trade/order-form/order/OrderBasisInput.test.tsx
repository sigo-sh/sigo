// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  orderDraftTestDriver,
  PerpMarket,
  seedOrderDraft,
  TradeCapacity,
} from "@sigla/perps/testing";
import { setOrderSizeUnit } from "@sigla/trade-settings";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket } from "../PerpsOrderTicketContext.fixture";
import { OrderBasisInput } from "./OrderBasisInput";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const capacity = new TradeCapacity({
  tradingMode: { marginMode: "cross", leverage: 10 },
  coin: "ETH",
  availableToTrade: ["1000", "1000"],
  maxTradeSzs: ["10", "10"],
  markPx: "100",
});
const sizeContext = { market, leverage: 20, marginMode: "cross" as const, capacity };
const render = (ui: ReactElement) => renderWithPerpsOrderTicket(ui, { market, input: sizeContext });

beforeEach(() => {
  seedOrderDraft();
  setOrderSizeUnit("base");
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
  setOrderSizeUnit("base");
});

// 设计稿 pc/order-form.jsx「Unit Preference」：三档 radio（USDC / coin / Initial Margin）带说明，
// 推翻 SIGLA-374 第 3 条的两档裁决；字段 label 仍恒为 Size。
describe("web Perps Size 单位 projection — Unit Preference", () => {
  it("selector 列出 USDC / coin / Initial Margin 三档 radio，字段 label 恒为 Size", async () => {
    const user = userEvent.setup();
    render(<OrderBasisInput market={market} />);

    expect(screen.getByRole("textbox", { name: "Size" })).toBeTruthy();
    expect(screen.getByTestId("basis-select").textContent).toContain("ETH");
    await user.click(screen.getByTestId("basis-select"));
    expect(screen.getByText("Unit Preference")).toBeTruthy();
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-testid"))).toEqual([
      "basis-value",
      "basis-size",
      "basis-margin",
    ]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(screen.getByTestId("basis-margin").textContent).toContain("USDC · Initial Margin");
    expect(screen.getByTestId("basis-margin").textContent).toContain("margin × 20x leverage");
    expect(screen.queryByText(/\(Size\)|\(Value\)|USDC \(Margin\)/)).toBeNull();

    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("basis-select"));
    await user.click(screen.getByTestId("basis-value"));
    expect(screen.getByRole("textbox", { name: "Size" })).toBeTruthy();
    expect(screen.getByTestId("basis-select").textContent).toContain("USDC");
  });

  it("选 Initial Margin 后触发器显示 Margin，输入框切到 margin 口径", async () => {
    const user = userEvent.setup();
    seedOrderDraft({ tab: "limit", price: "100", sizeInput: "1" });
    render(<OrderBasisInput market={market} />);

    await user.click(screen.getByTestId("basis-select"));
    await user.click(screen.getByTestId("basis-margin"));

    expect(screen.getByTestId("basis-select").textContent).toContain("Margin");
    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "margin",
      marginInput: "",
    });
    expect(screen.getByTestId<HTMLInputElement>("size-input").value).toBe("");
  });
});

// SIGLA-1102：USDC / Margin 档与基础币档同一前导零规则，逐键即折叠。
describe("Size 三档前导零规整 — SIGLA-1102", () => {
  it.each(["value", "margin"] as const)("%s 档逐键 00.5 聚焦中即规整为 0.5", async (basis) => {
    const user = userEvent.setup();
    seedOrderDraft({ tab: "limit", price: "100" });
    render(<OrderBasisInput market={market} />);

    await user.click(screen.getByTestId("basis-select"));
    await user.click(screen.getByTestId(`basis-${basis}`));
    const input = screen.getByTestId<HTMLInputElement>("size-input");
    await user.type(input, "00.5");

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("0.5");
  });
});

// SIGLA-1109：对齐官方——输入框恒为裸数字，千分位只留给只读展示（footer / 确认弹窗）。
describe("Size 输入框失焦不带千分位 — SIGLA-1109", () => {
  it.each(["value", "margin"] as const)("%s 档键入 12345.6 失焦后渲染裸串", async (basis) => {
    const user = userEvent.setup();
    seedOrderDraft({ tab: "limit", price: "100" });
    render(<OrderBasisInput market={market} />);

    await user.click(screen.getByTestId("basis-select"));
    await user.click(screen.getByTestId(`basis-${basis}`));
    const input = screen.getByTestId<HTMLInputElement>("size-input");
    await user.type(input, "12345.6");
    fireEvent.blur(input);

    expect(input.value).toBe("12345.60");
  });

  it("USDC 档外部写入（% / 盘口回填）的大额 Size 不带千分位", () => {
    seedOrderDraft({ tab: "limit", price: "100", orderBasis: "value", valueInput: "52445.18" });
    render(<OrderBasisInput market={market} />);

    expect(screen.getByTestId<HTMLInputElement>("size-input").value).toBe("52445.18");
  });
});

describe("下单数量百分比输入 — SIGLA-150", () => {
  it("显示整数百分比，并用同一方向的 Max 反填 Size — SIGLA-216", () => {
    const directionalCapacity = new TradeCapacity({
      tradingMode: { marginMode: "cross", leverage: 10 },
      coin: "ETH",
      availableToTrade: ["528", "623"],
      maxTradeSzs: ["7.3154", "8.1254"],
      markPx: "1800",
    });
    seedOrderDraft({ price: "1800", sizeInput: "1" });
    renderWithPerpsOrderTicket(<OrderBasisInput market={market} />, {
      market,
      input: { ...sizeContext, capacity: directionalCapacity },
    });

    const percentInput = screen.getByTestId<HTMLInputElement>("size-percent-input");
    expect(percentInput.value).toBe("14");

    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "50" } });
    expect(screen.getByTestId<HTMLInputElement>("size-input").value).toBe("3.6577");
  });

  it("百分比输入与数量、滑杆共享同一个派生值", () => {
    render(<OrderBasisInput market={market} />);

    const percentInput = screen.getByTestId<HTMLInputElement>("size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "33" } });

    expect(orderDraftTestDriver.read().sizeInput).toBe("3.3");
    expect(percentInput.value).toBe("33");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("33");

    const sizeInput = screen.getByTestId<HTMLInputElement>("size-input");
    fireEvent.change(sizeInput, { target: { value: "4" } });
    fireEvent.blur(percentInput);

    expect(percentInput.value).toBe("40");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("40");
  });

  it("小数与超过 100 的按键被拒绝，保留上一个值并提示", () => {
    render(<OrderBasisInput market={market} />);

    const percentInput = screen.getByTestId<HTMLInputElement>("size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "33" } });
    fireEvent.change(percentInput, { target: { value: "33." } });

    expect(percentInput.value).toBe("33");
    expect(orderDraftTestDriver.read().sizeInput).toBe("3.3");
    expect(screen.getByRole("alert").textContent).toContain("whole number from 0 to 100");

    fireEvent.change(percentInput, { target: { value: "101" } });
    expect(percentInput.value).toBe("33");
    expect(orderDraftTestDriver.read().sizeInput).toBe("3.3");
  });

  // SIGLA-1108：对齐官方——% 清空即清空当前 basis 的数量输入，blur 后 % 回 0。
  it.each([
    ["size", "sizeInput"],
    ["value", "valueInput"],
    ["margin", "marginInput"],
  ] as const)("%s 档清空百分比同步清空数量输入", async (basis, field) => {
    const user = userEvent.setup();
    seedOrderDraft({ tab: "limit", price: "100" });
    render(<OrderBasisInput market={market} />);

    await user.click(screen.getByTestId("basis-select"));
    await user.click(screen.getByTestId(`basis-${basis}`));
    const percentInput = screen.getByTestId<HTMLInputElement>("size-percent-input");
    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "10" } });
    expect(orderDraftTestDriver.read()[field]).not.toBe("");

    fireEvent.change(percentInput, { target: { value: "" } });

    expect(percentInput.value).toBe("");
    expect(orderDraftTestDriver.read()[field]).toBe("");
    expect(screen.getByTestId<HTMLInputElement>("size-input").value).toBe("");
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe("0");

    fireEvent.blur(percentInput);
    expect(percentInput.value).toBe("0");
  });

  it("可用额度缺失时显示 0，输入百分比不清空数量", () => {
    seedOrderDraft({ sizeInput: "1" });
    renderWithPerpsOrderTicket(<OrderBasisInput market={market} />, {
      market,
      input: { leverage: 20, marginMode: "cross" },
    });

    const percentInput = screen.getByTestId<HTMLInputElement>("size-percent-input");
    expect(percentInput.value).toBe("0");

    fireEvent.focus(percentInput);
    fireEvent.change(percentInput, { target: { value: "50" } });
    expect(orderDraftTestDriver.read().sizeInput).toBe("1");
  });
});

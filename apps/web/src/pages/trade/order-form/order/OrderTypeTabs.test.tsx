// @vitest-environment jsdom
/**
 * OrderTypeTabs —— 订单类型 tab 装配契约：Market / Limit 直选写 draft.tab、Pro 下拉 8 项
 * 选中写 tab，条件单激活时 line tabs 让位（tabsValue 空）+ 下拉 trigger 显示当前类型标签；
 * 行尾 ⓘ 出当前类型的定义。纯装配壳：状态走真实 order-ticket reducer，无金融逻辑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { orderDraftTestDriver, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { OrderTypeTabs } from "./OrderTypeTabs";

// Radix DropdownMenu 在 jsdom 缺失 pointer-capture / scrollIntoView 垫片，否则开合抛错。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

// Radix Tabs / DropdownMenu 靠 pointer 序列激活，jsdom 下裸 click 不触发。
function activate(el: Element): void {
  fireEvent.pointerDown(el, { button: 0, ctrlKey: false });
  fireEvent.mouseDown(el, { button: 0, ctrlKey: false });
  fireEvent.mouseUp(el, { button: 0, ctrlKey: false });
  fireEvent.click(el);
}

beforeEach(() => {
  seedOrderDraft();
});
afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("OrderTypeTabs", () => {
  it("默认 limit：type-limit active、Pro trigger 显示占位标签", () => {
    render(<OrderTypeTabs />);
    expect(screen.getByTestId("type-limit").getAttribute("data-state")).toBe("active");
    expect(screen.getByTestId("type-market").getAttribute("data-state")).toBe("inactive");
    expect(screen.getByTestId("type-conditional").textContent).toContain("Pro");
  });

  it("按稿顺序 Market、Limit、Pro 展示顶层订单类型", () => {
    render(<OrderTypeTabs />);
    const [first, second] = screen.getAllByRole("tab");
    // Pro 的 chevron 是 svg，不进 textContent。
    expect([
      first?.textContent,
      second?.textContent,
      screen.getByTestId("type-conditional").textContent,
    ]).toEqual(["Market", "Limit", "Pro"]);
  });

  it("点 Market → 写 draft.tab=market 且 tab 高亮转移", () => {
    render(<OrderTypeTabs />);
    activate(screen.getByTestId("type-market"));
    expect(orderDraftTestDriver.read().tab).toBe("market");
    expect(screen.getByTestId("type-market").getAttribute("data-state")).toBe("active");
    expect(screen.getByTestId("type-limit").getAttribute("data-state")).toBe("inactive");
  });

  it("Pro 下拉按官方顺序与命名展示，选中 Chase 后 trigger 显示 Chase", () => {
    render(<OrderTypeTabs />);
    activate(screen.getByTestId("type-conditional"));
    // 下拉内容 portal 到 document.body，顺序与用户可见 label 都是公开交互契约。
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Chase",
      "Scale",
      "Stop Limit",
      "Stop Market",
      "Take Limit",
      "Take Market",
      // Trailing Stop 排第 7（官方 Pro 菜单同序，SIGLA-373 / FINDINGS §5）。
      "Trailing Stop",
      "TWAP",
      // 末项 Learn More（官方同位，SIGLA-1111）：开说明弹窗，不是订单类型。
      "Learn More",
    ]);
    activate(screen.getByText("Chase"));
    expect(orderDraftTestDriver.read().tab).toBe("chase");
    expect(screen.getByTestId("type-conditional").textContent).toContain("Chase");

    // 再展开：当前类型带选中态（uikit DropdownMenuItem `data-selected`），其余没有。
    activate(screen.getByTestId("type-conditional"));
    expect(screen.getByTestId("type-chase").hasAttribute("data-selected")).toBe(true);
    expect(screen.getByTestId("type-scale").hasAttribute("data-selected")).toBe(false);
    activate(screen.getByTestId("type-chase"));

    activate(screen.getByTestId("type-market"));
    expect(orderDraftTestDriver.read().tab).toBe("market");
    expect(screen.getByTestId("type-conditional").textContent).toContain("Pro");
  });

  it("选中 Trailing Stop → 写 draft.tab=trailingStop 且 trigger 显示该标签（非 disabled 死入口）", () => {
    render(<OrderTypeTabs />);
    activate(screen.getByTestId("type-conditional"));
    const item = screen.getByTestId("type-trailing-stop");
    expect(item.getAttribute("aria-disabled")).toBeNull();
    activate(item);
    expect(orderDraftTestDriver.read().tab).toBe("trailingStop");
    expect(screen.getByTestId("type-conditional").textContent).toContain("Trailing Stop");
  });

  it("tab 为条件单类型时：line tabs 让位（limit/market 均 inactive），trigger 显示该类型标签", () => {
    seedOrderDraft({ tab: "scale" });
    render(<OrderTypeTabs />);
    expect(screen.getByTestId("type-limit").getAttribute("data-state")).toBe("inactive");
    expect(screen.getByTestId("type-market").getAttribute("data-state")).toBe("inactive");
    const trigger = screen.getByTestId("type-conditional");
    expect(trigger.textContent).toContain("Scale");
    expect(trigger.className).toContain("after:opacity-100");
  });

  it("ⓘ 聚焦后出「当前类型名 + 官方定义」", async () => {
    seedOrderDraft({ tab: "trailingStop" });
    render(<OrderTypeTabs />);
    fireEvent.focus(screen.getByTestId("order-type-help"));
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("Trailing Stop");
    expect(tip.textContent).toContain("retraces from its best level");
  });

  it("Chase 的 ⓘ 点击后展开停止追价与撤单说明，Escape 可关闭", async () => {
    seedOrderDraft({ tab: "chase" });
    render(<OrderTypeTabs />);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("order-type-help"));
    const help = await screen.findByRole("dialog", { name: "Chase" });
    expect(help.textContent).toContain("A Post Only (ALO) limit order");
    expect(help.textContent).toContain(
      "Any remaining order stays in Open Orders and can still fill.",
    );
    expect(help.textContent).toContain("Terminate stops chasing and cancels the remaining order.");

    fireEvent.keyDown(help, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Learn More 打开 About Order Types：不改 ticket，10 个 tab 同序、默认选中当前类型，正文与 ⓘ 同源", async () => {
    seedOrderDraft({ tab: "trailingStop" });
    render(<OrderTypeTabs />);
    activate(screen.getByTestId("type-conditional"));
    expect(screen.getByTestId("type-learn-more").hasAttribute("data-selected")).toBe(false);
    activate(screen.getByTestId("type-learn-more"));

    const dialog = await screen.findByRole("dialog", { name: "About Order Types" });
    expect(orderDraftTestDriver.read().tab).toBe("trailingStop");
    expect(screen.getByTestId("type-conditional").textContent).toContain("Trailing Stop");

    const tabs = within(dialog).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Market",
      "Limit",
      "Chase",
      "Scale",
      "Stop Limit",
      "Stop Market",
      "Take Limit",
      "Take Market",
      "Trailing Stop",
      "TWAP",
    ]);
    expect(within(dialog).getByRole("tab", { selected: true }).textContent).toBe("Trailing Stop");
    expect(within(dialog).getByRole("tabpanel").textContent).toContain(
      "retraces from its best level",
    );

    const docs = within(dialog).getByTestId("about-order-types-docs");
    expect(docs.getAttribute("href")).toBe(
      "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types",
    );
    expect(docs.getAttribute("target")).toBe("_blank");
    expect(docs.getAttribute("rel")).toBe("noopener noreferrer");

    // 切到 Chase tab：定义 + 停止追价说明（与 Chase ⓘ 同源）。
    activate(within(dialog).getByTestId("about-order-type-chase"));
    const chasePanel = within(dialog).getByRole("tabpanel");
    expect(chasePanel.textContent).toContain("A Post Only (ALO) limit order");
    expect(chasePanel.textContent).toContain(
      "Terminate stops chasing and cancels the remaining order.",
    );
    expect(orderDraftTestDriver.read().tab).toBe("trailingStop");
  });
});

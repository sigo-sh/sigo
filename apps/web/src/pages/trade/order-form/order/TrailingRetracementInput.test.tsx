// @vitest-environment jsdom
/**
 * Trailing Stop 输入段装配契约（SIGLA-373）——回撤（含单位/快捷值）与可选激活价两段。
 * 官方字段顺序是 Retracement 在 Size 之上、Activation Price 在 Size 之下，故拆两个组件。
 * 形态判官：`.scratch/hl-trailing-stop/FINDINGS.md` §5（官方 perps 下单面实测）。
 * 纯装配壳：草稿写入走真实 order-ticket reducer，本层不做金融校验。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { orderDraftTestDriver, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";

import { cleanup, fireEvent, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { renderWithPerpsOrderTicket as render } from "../PerpsOrderTicketContext.fixture";
import { TrailingActivationPriceField } from "./TrailingActivationPriceField";
import { TrailingRetracementInput } from "./TrailingRetracementInput";

// Radix DropdownMenu 在 jsdom 缺 pointer-capture / scrollIntoView 垫片。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function activate(element: Element): void {
  fireEvent.pointerDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseDown(element, { button: 0, ctrlKey: false });
  fireEvent.mouseUp(element, { button: 0, ctrlKey: false });
  fireEvent.click(element);
}

function renderFields(
  props: Partial<{ retracementError: string; activationPriceError: string }> = {},
) {
  return render(
    <>
      <TrailingRetracementInput error={props.retracementError} />
      <TrailingActivationPriceField error={props.activationPriceError} />
    </>,
    { market },
  );
}

beforeEach(() => {
  seedOrderDraft({ tab: "trailingStop" });
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("TrailingStopFields — 回撤输入与单位", () => {
  it("回撤输入写进草稿", () => {
    renderFields();
    fireEvent.change(screen.getByTestId("trailing-retracement-input"), {
      target: { value: "20" },
    });
    expect(orderDraftTestDriver.read().trailingRetracement).toBe("20");
  });

  it("默认 % 档带 5% / 10% 快捷值，点击写回草稿", () => {
    renderFields();
    expect(screen.getByTestId("trailing-retracement-unit").textContent).toContain("%");
    activate(screen.getByTestId("trailing-retracement-preset-10"));
    expect(orderDraftTestDriver.read().trailingRetracement).toBe("10");
  });

  it("切到 USDC 档：写单位 + 快捷按钮消失（官方同款）", () => {
    renderFields();
    activate(screen.getByTestId("trailing-retracement-unit"));
    activate(screen.getByTestId("trailing-retracement-unit-absolute"));

    expect(orderDraftTestDriver.read().trailingRetracementUnit).toBe("absolute");
    expect(screen.getByTestId("trailing-retracement-unit").textContent).toContain("USDC");
    expect(screen.queryByTestId("trailing-retracement-preset-5")).toBeNull();
    expect(screen.queryByTestId("trailing-retracement-preset-10")).toBeNull();
  });

  it("回撤错误文案渲染出来（不是只有颜色）", () => {
    renderFields({ retracementError: "Enter a retracement" });
    expect(screen.getByRole("alert").textContent).toContain("Enter a retracement");
  });
});

describe("TrailingStopFields — 激活价 checkbox", () => {
  it("默认不勾 ⇒ 无价格输入框（wire 的 activationPx 为 null）", () => {
    renderFields();
    expect(screen.queryByTestId("trailing-activation-input")).toBeNull();
  });

  it("勾选后出现输入框，输入写进草稿", () => {
    renderFields();
    fireEvent.click(screen.getByTestId("trailing-activation-checkbox"));
    expect(orderDraftTestDriver.read().trailingActivationEnabled).toBe(true);

    fireEvent.change(screen.getByTestId("trailing-activation-input"), {
      target: { value: "2600" },
    });
    expect(orderDraftTestDriver.read().trailingActivationPrice).toBe("2600");
  });

  it("取消勾选后输入框消失且草稿里的激活价被清掉（不带走隐藏输入）", () => {
    renderFields();
    fireEvent.click(screen.getByTestId("trailing-activation-checkbox"));
    fireEvent.change(screen.getByTestId("trailing-activation-input"), {
      target: { value: "2600" },
    });
    fireEvent.click(screen.getByTestId("trailing-activation-checkbox"));

    expect(orderDraftTestDriver.read().trailingActivationEnabled).toBe(false);
    expect(orderDraftTestDriver.read().trailingActivationPrice).toBe("");
    expect(screen.queryByTestId("trailing-activation-input")).toBeNull();
  });
});

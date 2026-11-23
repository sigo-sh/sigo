// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FloatingQuickOrder } from "./FloatingQuickOrder";

i18n.load("en-US", {});
i18n.activate("en-US");

function renderQuickOrder(amount = "", onAmountChange = vi.fn()) {
  const portalContainer = document.createElement("div");
  document.body.appendChild(portalContainer);
  render(
    <I18nProvider i18n={i18n}>
      <FloatingQuickOrder
        coin="ETH"
        marketPrice="2000"
        amount={amount}
        position={{ x: 0, y: 0 }}
        isSubmitting={false}
        buyDisabled={false}
        sellDisabled={false}
        portalContainer={portalContainer}
        onAmountChange={onAmountChange}
        onPositionChange={vi.fn()}
        onBuy={vi.fn()}
        onSell={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  );
  return {
    onAmountChange,
    input: screen.getByRole<HTMLInputElement>("textbox", { name: "Quick Order amount" }),
  };
}

describe("FloatingQuickOrder 快捷下单金额 —— SIGLA-1096/1314 同一整块闸", () => {
  it("粘贴 0.5abc 整块拒收，值不变", () => {
    const { onAmountChange, input } = renderQuickOrder();
    fireEvent.input(input, {
      target: { value: "0.5abc" },
      inputType: "insertFromPaste",
      data: "0.5abc",
    });
    expect(onAmountChange).not.toHaveBeenCalled();
  });

  it("粘贴 12abc 整块拒收，值不变", () => {
    const { onAmountChange, input } = renderQuickOrder();
    fireEvent.input(input, {
      target: { value: "12abc" },
      inputType: "insertFromPaste",
      data: "12abc",
    });
    expect(onAmountChange).not.toHaveBeenCalled();
  });

  it("粘贴合法十进制 1.5 接纳（自写 sanitizeDecimal 已退役，走 uikit 规则）", () => {
    const { onAmountChange, input } = renderQuickOrder();
    fireEvent.input(input, {
      target: { value: "1.5" },
      inputType: "insertFromPaste",
      data: "1.5",
    });
    expect(onAmountChange).toHaveBeenCalledWith("1.5");
  });
});

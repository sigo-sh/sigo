// @vitest-environment jsdom
/**
 * OrderRecoveryActions —— 下单票 verify 态的两条解除入口（ADR-0204 修订）：「核实订单状态」只回调
 * 重查（壳接到 `recoverUnknownOrder`，永不重发）；「我已核实」回调解除；重查在途 / 提交在途时的禁用口径。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OrderRecoveryActions } from "./OrderRecoveryActions";

afterEach(cleanup);

function renderActions(props: { readonly isRecovering?: boolean; readonly disabled?: boolean }) {
  const onRecover = vi.fn();
  const onVerified = vi.fn();
  render(
    <OrderRecoveryActions
      testIdPrefix="perps-order"
      isRecovering={props.isRecovering ?? false}
      disabled={props.disabled ?? false}
      onRecover={onRecover}
      onVerified={onVerified}
    />,
  );
  return { onRecover, onVerified };
}

describe("OrderRecoveryActions", () => {
  it("「核实订单状态」只触发重查，「我已核实」只触发解除", () => {
    const { onRecover, onVerified } = renderActions({});

    fireEvent.click(screen.getByTestId("perps-order-recover"));
    expect(onRecover).toHaveBeenCalledOnce();
    expect(onVerified).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("perps-order-verified"));
    expect(onVerified).toHaveBeenCalledOnce();
    expect(screen.getByText("Check order status")).toBeTruthy();
  });

  it("重查在途：「我已核实」禁用（结论未出前不让抢先解锁）", () => {
    renderActions({ isRecovering: true });
    expect(screen.getByTestId("perps-order-verified")).toHaveProperty("disabled", true);
  });

  it("提交在途：两颗都禁用", () => {
    renderActions({ disabled: true });
    expect(screen.getByTestId("perps-order-recover")).toHaveProperty("disabled", true);
    expect(screen.getByTestId("perps-order-verified")).toHaveProperty("disabled", true);
  });
});

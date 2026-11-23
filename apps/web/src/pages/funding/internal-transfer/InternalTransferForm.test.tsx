// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UserSignedWriteError } from "@sigla/shared-kernel";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { InternalTransferForm } from "./InternalTransferForm";

afterEach(cleanup);

const balances = {
  spotAvailableUsdc: new BigNumber("12.345678"),
  perpsWithdrawableUsdc: new BigNumber("56.789012"),
};

describe("InternalTransferForm", () => {
  it("默认 Perps→Spot，换向后路线卡与 Max 预设跟着来源余额走", () => {
    render(
      <InternalTransferForm balances={balances} pending={false} error={null} onSubmit={vi.fn()} />,
    );

    expect(screen.getByTestId("internal-transfer-route-from").textContent).toContain("Perps");
    expect(screen.getByTestId("internal-transfer-route-to").textContent).toContain("Spot");
    fireEvent.click(screen.getByRole("radio", { name: "Max" }));
    expect((screen.getByTestId("internal-transfer-amount-input") as HTMLInputElement).value).toBe(
      "56.789012",
    );

    fireEvent.click(screen.getByTestId("internal-transfer-route-flip"));
    expect(screen.getByTestId("internal-transfer-route-from").textContent).toContain("Spot");
    expect((screen.getByTestId("internal-transfer-amount-input") as HTMLInputElement).value).toBe(
      "",
    );
    fireEvent.click(screen.getByRole("radio", { name: "Max" }));
    expect((screen.getByTestId("internal-transfer-amount-input") as HTMLInputElement).value).toBe(
      "12.345678",
    );
  });

  it("initialDirection=spot-to-perps 时路线卡预设 Spot→Perps（SIGLA-1282 Transfer to Perps 入口）", () => {
    render(
      <InternalTransferForm
        balances={balances}
        pending={false}
        error={null}
        initialDirection="spot-to-perps"
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByTestId("internal-transfer-route-from").textContent).toContain("Spot");
    expect(screen.getByTestId("internal-transfer-route-to").textContent).toContain("Perps");
  });

  it("summary 预览划转后两侧余额", () => {
    render(
      <InternalTransferForm balances={balances} pending={false} error={null} onSubmit={vi.fn()} />,
    );
    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "6.789012" },
    });

    expect(screen.getByText("50.00 USDC")).toBeTruthy();
    expect(screen.getByText("19.13 USDC")).toBeTruthy();
    expect(screen.getByTestId("internal-transfer-submit").textContent).toBe(
      "Transfer 6.789012 USDC",
    );
  });

  it("互换按钮翻转方向并按新来源余额校验提交", () => {
    const onSubmit = vi.fn();
    render(
      <InternalTransferForm balances={balances} pending={false} error={null} onSubmit={onSubmit} />,
    );

    fireEvent.click(screen.getByTestId("internal-transfer-route-flip"));
    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "12.345679" },
    });
    expect((screen.getByTestId("internal-transfer-submit") as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));
    expect(onSubmit).toHaveBeenCalledWith({ amountUsdc: "12", direction: "spot-to-perps" });
  });

  it("结果未确认：展示核对提示，同一表单不能一键重发；rejected 仍可重试", () => {
    const onSubmit = vi.fn();
    const view = render(
      <InternalTransferForm
        balances={balances}
        pending={false}
        error={new UserSignedWriteError("ambiguous", "fetch failed")}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "5" },
    });

    expect(screen.getByTestId("unconfirmed-write-notice").textContent).toMatch(
      /^Result not confirmed\./,
    );
    expect((screen.getByTestId("internal-transfer-submit") as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(
      <InternalTransferForm
        balances={balances}
        pending={false}
        error={new UserSignedWriteError("rejected", "Insufficient balance")}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.queryByTestId("unconfirmed-write-notice")).toBeNull();
    expect((screen.getByTestId("internal-transfer-submit") as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("提交失败后保留方向与金额并展示错误，可再次提交", () => {
    const onSubmit = vi.fn();
    const view = render(
      <InternalTransferForm balances={balances} pending={false} error={null} onSubmit={onSubmit} />,
    );
    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "7.5" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));

    view.rerender(
      <InternalTransferForm
        balances={balances}
        pending={false}
        error={new Error("Insufficient balance")}
        onSubmit={onSubmit}
      />,
    );
    expect((screen.getByTestId("internal-transfer-amount-input") as HTMLInputElement).value).toBe(
      "7.5",
    );
    expect(screen.getByRole("alert").textContent).toContain("Insufficient balance");

    fireEvent.click(screen.getByTestId("internal-transfer-submit"));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});

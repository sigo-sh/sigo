// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import type {
  LendingActionFactory,
  SubmitLendingWithdrawInput,
  WithdrawDialogOption,
} from "@sigla/lending";

import {
  fakeLendingActions,
  lendingReceipt,
  presented,
  type FakeLendingState,
} from "@/account/components/lending/lendingActions.fixture";
import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { WithdrawDialog } from "./WithdrawDialog";

vi.mock(
  "@/account/components/account-activity/useOrderReceiptPresenter",
  async () =>
    (await import("@/account/components/lending/lendingActions.fixture")).receiptPresenterModule,
);

const USDC = 0;
const HORSE = 3;
const HYPE = 150;
const rows = [
  option(USDC, "USDC", "quote", "10.00557979", "10.00557979"),
  option(HORSE, "HORSE", "quote", "0", "0"),
  // 有债：总供给 1 HYPE，Available To Withdraw 只有 0.78906112（spike 实测值）。
  option(HYPE, "HYPE", "collateral", "1", "0.789061128"),
];
const isCurrentSession = () => true;

function option(
  token: number,
  asset: string,
  role: WithdrawDialogOption["role"],
  yourSupplied: string,
  availableToWithdraw: string,
): WithdrawDialogOption {
  return {
    token,
    asset,
    role,
    weiDecimals: 8,
    yourSupplied: new BigNumber(yourSupplied),
    availableToWithdraw: new BigNumber(availableToWithdraw),
  };
}

function render(ui: ReactElement) {
  const wrap = (element: ReactElement) => (
    <TradingWriteIntentAdapterProvider
      gateKind="Ready"
      guard={() => true}
      requestEnableTrading={() => undefined}
      connect={() => undefined}
    >
      {element}
    </TradingWriteIntentAdapterProvider>
  );
  const view = renderWithI18n(wrap(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

function mutation(
  overrides: Partial<FakeLendingState<SubmitLendingWithdrawInput>> = {},
): LendingActionFactory<SubmitLendingWithdrawInput> {
  return fakeLendingActions(overrides);
}

afterEach(cleanup);
beforeEach(() => {
  presented.length = 0;
});
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("WithdrawDialog", () => {
  it("非 pending 时 Escape 可关闭；pending 时 Escape 不关闭", async () => {
    const user = userEvent.setup();
    const idle = vi.fn();
    const first = render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation(), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={idle}
        onSuccess={vi.fn()}
      />,
    );
    await user.keyboard("{Escape}");
    expect(idle).toHaveBeenCalledWith(false);
    first.unmount();

    const pending = vi.fn();
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation({ isPending: true }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={pending}
        onSuccess={vi.fn()}
      />,
    );
    await user.keyboard("{Escape}");
    expect(pending).not.toHaveBeenCalled();
  });

  it("非 pending 时点击遮罩可关闭；pending 时点击遮罩不关闭", async () => {
    const user = userEvent.setup();
    const idle = vi.fn();
    const first = render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation(), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={idle}
        onSuccess={vi.fn()}
      />,
    );
    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);
    await waitFor(() => expect(idle).toHaveBeenCalledWith(false));
    first.unmount();

    const pending = vi.fn();
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation({ isPending: true }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={pending}
        onSuccess={vi.fn()}
      />,
    );
    const pendingOverlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(pendingOverlay).not.toBeNull();
    await user.click(pendingOverlay!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pending).not.toHaveBeenCalled();
  });

  it("呈现行资产、已供应 MAX 与独立 Withdraw 文案", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation(), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={onOpenChange}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Withdraw" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Withdraw asset" }).textContent).toContain("USDC");
    expect(screen.getByTestId("withdraw-max").textContent).toBe("MAX: 10.00557979 USDC");
    expect(screen.getByTestId("withdraw-total-supplied").textContent).toBe("10.00557979 USDC");
    expect(screen.getByTestId("withdraw-available").textContent).toBe("10.00557979 USDC");
    // Quote Reserve 无「Repay borrows」说明。
    expect(screen.queryByText("Repay borrows to withdraw collateral.")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    // 官方弹窗无副标题，资产字段改为可见 Withdraw 标签（与官方结构一致）。
    expect(screen.queryByText(/Select an asset and amount/)).toBeNull();
    const assetField = screen.getByRole("combobox", { name: "Withdraw asset" });
    expect(screen.getByText("Withdraw", { selector: "label" }).getAttribute("for")).toBe(
      assetField.id,
    );
  });

  it("零供应行仍可打开并按资产精度显示 MAX，但不能提交", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: HORSE }}
        capability={{ actions: mutation({ submit }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByTestId("withdraw-max").textContent).toBe("MAX: 0.00000000 HORSE");
    expect((screen.getByTestId("withdraw-max") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("withdraw-confirm") as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(submit).not.toHaveBeenCalled();
  });

  it("MAX 回填完整供应量但提交 full，手输同值提交 partial canonical string", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation({ submit }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("withdraw-max"));
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("10.00557979");
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(submit).toHaveBeenLastCalledWith({ token: 0, asset: "USDC", intent: { kind: "full" } });

    await user.clear(screen.getByPlaceholderText("Amount"));
    await user.type(screen.getByPlaceholderText("Amount"), "010.005579790");
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: 0,
      asset: "USDC",
      intent: { kind: "partial", amount: "10.00557979" },
    });
  });

  it.each(["", "abc", "0"])("非法 partial %s ⇒ Confirm 禁用、零提交、无错误行", async (amount) => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    render(
      <WithdrawDialog
        open
        selection={{
          options: [option(USDC, "USDC", "quote", "10", "10")],
          selectedToken: USDC,
        }}
        capability={{ actions: mutation({ submit }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    if (amount !== "") await user.type(screen.getByPlaceholderText("Amount"), amount);
    expect((screen.getByTestId("withdraw-confirm") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("withdraw-confirm").textContent).toBe("Confirm");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("超精度按键静默拒绝：多余小数位不上屏，无可见错误，仅 sr-only 播报（ADR-0140 决策 3/6）", async () => {
    const user = userEvent.setup();
    render(
      <WithdrawDialog
        open
        selection={{ options: [option(USDC, "USDC", "quote", "10", "10")], selectedToken: USDC }}
        capability={{ actions: mutation({}), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText<HTMLInputElement>("Amount");
    await user.type(input, "1.000000001");

    expect(input.value).toBe("1.00000000");
    expect(screen.queryByRole("alert")).toBeNull();
    const field = input.closest('[data-slot="field"]') as HTMLElement;
    expect(within(field).getByRole("status").textContent).not.toBe("");
  });

  it("下拉列全部 reserve；换资产清空金额与上次结果", async () => {
    const user = userEvent.setup();
    const onSelectToken = vi.fn();
    const reset = vi.fn();
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{
          actions: mutation({
            reset,
            lastReceipt: lendingReceipt("lending.rejected", { error: "Rejected" }),
          }),
          isCurrentSession,
        }}
        onSelectToken={onSelectToken}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText("Amount"), "5");
    reset.mockClear();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Withdraw asset" }), {
      key: "ArrowDown",
    });
    expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual([
      "USDC",
      "HORSE",
      "HYPE",
    ]);
    await user.click(screen.getByRole("option", { name: "HORSE" }));

    expect(onSelectToken).toHaveBeenCalledWith(HORSE);
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("");
    expect(reset).toHaveBeenCalledOnce();
  });

  it("pending 禁止重复 Confirm 与关闭", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{
          actions: mutation({ isPending: true }),
          isCurrentSession,
        }}
        onSelectToken={vi.fn()}
        onOpenChange={onOpenChange}
        onSuccess={vi.fn()}
      />,
    );
    expect((screen.getByTestId("withdraw-confirm") as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("结果不明：内联核实提示且 Confirm 锁住；身份切换后的 ack 不关闭新 session", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const view = render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{
          actions: mutation({
            awaitingConfirmation: true,
            lastReceipt: lendingReceipt("lending.unconfirmed", { operation: "withdraw" }),
          }),
          isCurrentSession,
        }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={onSuccess}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Withdraw status is unknown. Check authoritative balances.",
    );
    expect((screen.getByTestId("withdraw-confirm") as HTMLButtonElement).disabled).toBe(true);

    view.rerender(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{ actions: mutation(), isCurrentSession: () => false }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={onSuccess}
      />,
    );
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(presented.map((entry) => entry.message)).toEqual([
      "Withdraw for the previous account completed. Check authoritative balances.",
    ]);
    expect(onSuccess).not.toHaveBeenCalled();
  });
  it("Collateral：MAX = Available To Withdraw（被借款锁住的部分不可取），信息行带 Repay 说明，提交 full", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: HYPE }}
        capability={{ actions: mutation({ submit }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByTestId("withdraw-total-supplied").textContent).toBe("1.00000000 HYPE");
    expect(screen.getByTestId("withdraw-available").textContent).toBe("0.78906112 HYPE");
    expect(screen.getByTestId("withdraw-max").textContent).toBe("MAX: 0.78906112 HYPE");
    // Collateral 分组下仍无副标题、Withdraw 标签不变，不随 role 产生矛盾文案。
    expect(screen.queryByText(/Select an asset and amount/)).toBeNull();
    const assetField = screen.getByRole("combobox", { name: "Withdraw asset" });
    expect(screen.getByText("Withdraw", { selector: "label" }).getAttribute("for")).toBe(
      assetField.id,
    );
    await user.hover(screen.getByText("Available to Withdraw"));
    expect(
      (await screen.findAllByText("Repay borrows to withdraw collateral.")).length,
    ).toBeGreaterThan(0);

    await user.click(screen.getByTestId("withdraw-max"));
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("0.78906112");
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: HYPE,
      asset: "HYPE",
      intent: { kind: "full" },
    });
  });

  it("金额 > Available To Withdraw（即使未超总供给）⇒ Insufficient Funds 禁用", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: HYPE }}
        capability={{ actions: mutation({ submit }), isCurrentSession }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText("Amount"), "0.85");
    const button = screen.getByTestId("withdraw-confirm") as HTMLButtonElement;
    expect(button.textContent).toBe("Insufficient Funds");
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("受理：presenter 出 Withdrew {token} 并关窗；拒单 Insufficient collateral 内联走本地化映射", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const accepted = lendingReceipt("lending.withdrawn", { operation: "withdraw", token: "USDC" });
    render(
      <WithdrawDialog
        open
        selection={{ options: rows, selectedToken: USDC }}
        capability={{
          actions: mutation({
            lastReceipt: lendingReceipt("lending.rejected", {
              error: "Borrow/Lend error: Insufficient collateral for operation",
            }),
            submit: vi.fn(() => Promise.resolve(accepted)),
          }),
          isCurrentSession,
        }}
        onSelectToken={vi.fn()}
        onOpenChange={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    expect(screen.getByRole("alert").textContent).toBe("Insufficient collateral for this action.");
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("withdraw-confirm"));
    expect(presented).toEqual([{ receipt: accepted, message: "Withdrew USDC" }]);
    expect(onSuccess).toHaveBeenCalledWith("USDC");
  });
});

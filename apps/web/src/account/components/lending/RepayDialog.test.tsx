// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import type { LendingActionFactory, SubmitLendingRepayInput } from "@sigla/lending";
import { projectRepayDialogOption } from "@sigla/lending/testing";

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

import { RepayDialog } from "./RepayDialog";

vi.mock(
  "@/account/components/account-activity/useOrderReceiptPresenter",
  async () =>
    (await import("@/account/components/lending/lendingActions.fixture")).receiptPresenterModule,
);

const USDC = 0;
const USDT = 268;
const isCurrentSession = () => true;

function repayOption(token: number, asset: string, borrowed: string, spotAvailable: string) {
  return projectRepayDialogOption({
    token,
    asset,
    weiDecimals: 8,
    borrowed: new BigNumber(borrowed),
    spotAvailable: new BigNumber(spotAvailable),
  });
}

// spike：Total Borrowed 10.00000057 USDC，官方 Repay MAX 10.00000058 USDC。
const options = [
  repayOption(USDT, "USDT0", "1", "0"),
  repayOption(USDC, "USDC", "10.00000057", "299.64"),
];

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
  overrides: Partial<FakeLendingState<SubmitLendingRepayInput>> = {},
): LendingActionFactory<SubmitLendingRepayInput> {
  return fakeLendingActions(overrides);
}

afterEach(cleanup);
beforeEach(() => {
  presented.length = 0;
});
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function renderRepay(
  actions = mutation(),
  overrides: {
    readonly options?: ReturnType<typeof repayOption>[];
    readonly onSuccess?: () => void;
  } = {},
) {
  return render(
    <RepayDialog
      open
      selection={{ options: overrides.options ?? options, selectedToken: USDC }}
      capability={{ actions, isCurrentSession }}
      onSelectToken={vi.fn()}
      onOpenChange={vi.fn()}
      onSuccess={overrides.onSuccess ?? vi.fn()}
    />,
  );
}

describe("RepayDialog", () => {
  it("非 pending 时 Escape 可关闭；pending 时 Escape 不关闭", async () => {
    const user = userEvent.setup();
    const idle = vi.fn();
    const first = render(
      <RepayDialog
        open
        selection={{ options: options, selectedToken: USDC }}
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
      <RepayDialog
        open
        selection={{ options: options, selectedToken: USDC }}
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
      <RepayDialog
        open
        selection={{ options: options, selectedToken: USDC }}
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
      <RepayDialog
        open
        selection={{ options: options, selectedToken: USDC }}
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

  it("官方标题 / 副标题 / placeholder，资产下拉列有借款 token，信息行 Total Borrowed，MAX = borrowed + 10^-wei", async () => {
    renderRepay();

    expect(screen.getByRole("dialog", { name: "Repay" })).toBeTruthy();
    expect(screen.getByText("Repay borrows from your USDC available balance.")).toBeTruthy();
    expect(screen.getByPlaceholderText("Amount to Repay")).toBeTruthy();
    expect(screen.getByTestId("repay-total-borrowed").textContent).toBe("10.00000057 USDC");
    expect(screen.getByTestId("repay-max").textContent).toBe("MAX: 10.00000058 USDC");
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Repay asset" }), { key: "ArrowDown" });
    expect(
      within(screen.getByRole("listbox"))
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["USDT0", "USDC"]);
  });

  it("Spot 覆盖借款时点 MAX 提交 max（协议 null 精确还清）；手输提交 partial canonical string", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() =>
      Promise.resolve(lendingReceipt("lending.repaid", { operation: "repay", token: "USDC" })),
    );
    const onSuccess = vi.fn();
    const view = renderRepay(mutation({ submit }), { onSuccess });

    await user.click(screen.getByTestId("repay-max"));
    expect((screen.getByTestId("repay-amount") as HTMLInputElement).value).toBe("10.00000058");
    await user.click(screen.getByTestId("repay-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "max" },
    });
    expect(onSuccess).toHaveBeenCalledWith("USDC");
    expect(presented.map((entry) => entry.message)).toEqual(["Repaid USDC"]);

    view.unmount();
    renderRepay(mutation({ submit }));
    fireEvent.change(screen.getByTestId("repay-amount"), { target: { value: "03.50" } });
    await user.click(screen.getByTestId("repay-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "partial", amount: "3.5" },
    });

    // 手输 ≥ Total Borrowed 也发 null：exact 会因利息累计残几 wei 撞「残债 0 或 ≥ $1」被拒
    fireEvent.change(screen.getByTestId("repay-amount"), { target: { value: "10.00000057" } });
    await user.click(screen.getByTestId("repay-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "max" },
    });
  });

  it("Spot available 不足借款：MAX 显示封顶到 Spot，提交仍发 null（协议按 Spot 还到底，SIGLA-1004）", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    renderRepay(mutation({ submit }), { options: [repayOption(USDC, "USDC", "10", "4.5")] });

    expect(screen.getByTestId("repay-max").textContent).toBe("MAX: 4.50000000 USDC");
    await user.click(screen.getByTestId("repay-max"));
    await user.click(screen.getByTestId("repay-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "max" },
    });
  });

  it("金额 > MAX ⇒ Insufficient Funds 置灰零提交；借款读不到时 MAX 不可点", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    const view = renderRepay(mutation({ submit }));

    fireEvent.change(screen.getByTestId("repay-amount"), { target: { value: "10.00000059" } });
    const confirm = screen.getByTestId("repay-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toBe("Insufficient Funds");
    expect(confirm.disabled).toBe(true);
    await user.click(confirm);
    expect(submit).not.toHaveBeenCalled();

    view.unmount();
    renderRepay(mutation({ submit }), {
      options: [
        projectRepayDialogOption({
          token: USDC,
          asset: "USDC",
          weiDecimals: 8,
          borrowed: undefined,
          spotAvailable: new BigNumber(5),
        }),
      ],
    });
    expect(screen.getByTestId("repay-total-borrowed").textContent).toBe("-- USDC");
    expect((screen.getByTestId("repay-max") as HTMLButtonElement).disabled).toBe(true);
  });

  it("频率限制拒单内联走本地化文案；被拒回执留窗不关", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const rejected = lendingReceipt("lending.rejected", {
      operation: "repay",
      token: "USDC",
      error: "Borrow/Lend error: Too many operations",
    });
    renderRepay(
      mutation({ lastReceipt: rejected, submit: vi.fn(() => Promise.resolve(rejected)) }),
      {
        onSuccess,
      },
    );
    expect(screen.getByText("Too many Earn actions. Try again in about a minute.")).toBeTruthy();

    fireEvent.change(screen.getByTestId("repay-amount"), { target: { value: "1" } });
    await user.click(screen.getByTestId("repay-confirm"));
    expect(presented.map((entry) => entry.message)).toEqual([
      "Too many Earn actions. Try again in about a minute.",
    ]);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

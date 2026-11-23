// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import type {
  BorrowDialogOption,
  LendingActionFactory,
  SubmitLendingBorrowInput,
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

import { BorrowDialog } from "./BorrowDialog";

vi.mock(
  "@/account/components/account-activity/useOrderReceiptPresenter",
  async () =>
    (await import("@/account/components/lending/lendingActions.fixture")).receiptPresenterModule,
);

const USDC = 0;
const USDT = 268;
// spike：1 HYPE 抵押、已借 10 USDC 时官方 Borrow MAX 37.40709943 USDC。
const options: ReadonlyArray<BorrowDialogOption> = [
  { token: USDT, asset: "USDT0", weiDecimals: 8, maxBorrow: new BigNumber("37.407099431") },
  { token: USDC, asset: "USDC", weiDecimals: 8, maxBorrow: new BigNumber("37.407099431") },
];
const isCurrentSession = () => true;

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
  overrides: Partial<FakeLendingState<SubmitLendingBorrowInput>> = {},
): LendingActionFactory<SubmitLendingBorrowInput> {
  return fakeLendingActions(overrides);
}

afterEach(cleanup);
beforeEach(() => {
  presented.length = 0;
});
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function renderBorrow(
  actions = mutation(),
  overrides: {
    readonly options?: ReadonlyArray<BorrowDialogOption>;
    readonly onSuccess?: () => void;
  } = {},
) {
  return render(
    <BorrowDialog
      open
      selection={{ options: overrides.options ?? options, selectedToken: USDC }}
      capability={{ actions, isCurrentSession }}
      onSelectToken={vi.fn()}
      onOpenChange={vi.fn()}
      onSuccess={overrides.onSuccess ?? vi.fn()}
    />,
  );
}

describe("BorrowDialog", () => {
  it("非 pending 时 Escape 可关闭；pending 时 Escape 不关闭", async () => {
    const user = userEvent.setup();
    const idle = vi.fn();
    const first = render(
      <BorrowDialog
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
      <BorrowDialog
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
      <BorrowDialog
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
      <BorrowDialog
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

  it("官方标题 / 副标题，资产下拉列 Quote Reserve，MAX = Max Borrow 按 weiDecimals 截断，无信息行", async () => {
    renderBorrow();

    expect(screen.getByRole("dialog", { name: "Borrow" })).toBeTruthy();
    expect(
      screen.getByText(
        "Borrow against your supplied collateral. To borrow, manually supply HYPE or BTC.",
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("borrow-max").textContent).toBe("MAX: 37.40709943 USDC");
    expect(screen.queryByRole("term")).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Borrow asset" }), { key: "ArrowDown" });
    expect(
      within(screen.getByRole("listbox"))
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["USDT0", "USDC"]);
  });

  it("点 MAX 回填展示额度并提交同一个显式 partial（不再发 null），手输同值结果一致（SIGLA-1398 包 I）", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() =>
      Promise.resolve(lendingReceipt("lending.borrowed", { operation: "borrow", token: "USDC" })),
    );
    const onSuccess = vi.fn();
    const view = renderBorrow(mutation({ submit }), { onSuccess });

    await user.click(screen.getByTestId("borrow-max"));
    expect((screen.getByTestId("borrow-amount") as HTMLInputElement).value).toBe("37.40709943");
    await user.click(screen.getByTestId("borrow-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "partial", amount: "37.40709943" },
    });
    expect(onSuccess).toHaveBeenCalledWith("USDC");
    expect(presented.map((entry) => entry.message)).toEqual(["Borrowed USDC"]);

    view.unmount();
    renderBorrow(mutation({ submit }));
    fireEvent.change(screen.getByTestId("borrow-amount"), { target: { value: "037.40709943" } });
    await user.click(screen.getByTestId("borrow-confirm"));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "partial", amount: "37.40709943" },
    });
  });

  it("金额 > Max Borrow ⇒ 按钮 Insufficient Funds 置灰，零提交；Max Borrow unknown 时 MAX 不可点", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    const view = renderBorrow(mutation({ submit }));

    fireEvent.change(screen.getByTestId("borrow-amount"), { target: { value: "40" } });
    const confirm = screen.getByTestId("borrow-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toBe("Insufficient Funds");
    expect(confirm.disabled).toBe(true);
    await user.click(confirm);
    expect(submit).not.toHaveBeenCalled();

    view.unmount();
    renderBorrow(mutation({ submit }), {
      options: [{ token: USDC, asset: "USDC", weiDecimals: 8, maxBorrow: undefined }],
    });
    expect(screen.getByTestId("borrow-max").textContent).toBe("MAX: -- USDC");
    expect((screen.getByTestId("borrow-max") as HTMLButtonElement).disabled).toBe(true);
  });

  it("拒单走本地化文案（Insufficient collateral）", () => {
    renderBorrow(
      mutation({
        lastReceipt: lendingReceipt("lending.rejected", {
          error: "Borrow/Lend error: Insufficient collateral for operation",
        }),
      }),
    );
    expect(screen.getByText("Insufficient collateral for this action.")).toBeTruthy();
  });
});

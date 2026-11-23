// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import type {
  LendingActionFactory,
  SubmitLendingSupplyInput,
  SupplyDialogGroup,
} from "@sigla/lending";

import {
  fakeLendingActions,
  lendingReceipt,
  presented,
  type FakeLendingState,
} from "@/account/components/lending/lendingActions.fixture";
import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { SupplyDialog } from "./SupplyDialog";

vi.mock(
  "@/account/components/account-activity/useOrderReceiptPresenter",
  async () =>
    (await import("@/account/components/lending/lendingActions.fixture")).receiptPresenterModule,
);

const USDC = 0;
const HORSE = 3;
const HYPE = 150;
const isCurrentSession = () => true;

/** 投影给出的分组：Quote（USDC / HORSE）在前、Collateral（HYPE）在后。 */
function groupsWith(usdcAvailable: BigNumber | undefined): ReadonlyArray<SupplyDialogGroup> {
  return [
    {
      role: "quote",
      options: [
        { token: USDC, asset: "USDC", role: "quote", weiDecimals: 8, spotAvailable: usdcAvailable },
        {
          token: HORSE,
          asset: "HORSE",
          role: "quote",
          weiDecimals: 6,
          spotAvailable: new BigNumber("12.5"),
        },
      ],
    },
    {
      role: "collateral",
      options: [
        {
          token: HYPE,
          asset: "HYPE",
          role: "collateral",
          weiDecimals: 8,
          spotAvailable: new BigNumber("2.666756"),
        },
      ],
    },
  ];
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
  overrides: Partial<FakeLendingState<SubmitLendingSupplyInput>> = {},
): LendingActionFactory<SubmitLendingSupplyInput> {
  return fakeLendingActions(overrides);
}

afterEach(cleanup);
beforeEach(() => {
  presented.length = 0;
});
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("SupplyDialog", () => {
  function renderDialog(
    overrides: {
      readonly available?: BigNumber | undefined;
      readonly selectedToken?: number;
      readonly actions?: LendingActionFactory<SubmitLendingSupplyInput>;
      readonly isCurrentSession?: () => boolean;
      readonly onSelectToken?: (token: number) => void;
      readonly onOpenChange?: (open: boolean) => void;
      readonly onSuccess?: (ticker: string) => void;
    } = {},
  ) {
    const available = "available" in overrides ? overrides.available : new BigNumber("10");
    const props = {
      groups: groupsWith(available),
      selectedToken: overrides.selectedToken ?? USDC,
    };
    const element = (selectedToken: number) => (
      <SupplyDialog
        open
        selection={{ ...props, selectedToken }}
        capability={{
          actions: overrides.actions ?? mutation(),
          isCurrentSession: overrides.isCurrentSession ?? isCurrentSession,
        }}
        onSelectToken={overrides.onSelectToken ?? vi.fn()}
        onOpenChange={overrides.onOpenChange ?? vi.fn()}
        onSuccess={overrides.onSuccess ?? vi.fn()}
      />
    );
    const view = render(element(props.selectedToken));
    return { ...view, select: (token: number) => view.rerender(element(token)) };
  }

  function openAssetMenu() {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Supply asset" }), { key: "ArrowDown" });
  }

  it("呈现标准可访问 Dialog；MAX 按 weiDecimals 截断并补齐位数", () => {
    renderDialog({ available: new BigNumber("531.135031199") });

    expect(screen.getByRole("dialog", { name: "Supply to Earn" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Supply asset" }).textContent).toContain("USDC");
    expect(screen.getByPlaceholderText("Amount")).toBeTruthy();
    expect(screen.getByTestId("supply-max").textContent).toBe("MAX: 531.13503119 USDC");
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("下拉按 Reserve Role 分组：Supply to Earn（Quote）在前、Supply to Borrow（Collateral）在后，每项带 Spot available", () => {
    renderDialog();
    openAssetMenu();

    const quote = screen.getByTestId("supply-group-quote");
    const collateral = screen.getByTestId("supply-group-collateral");
    expect(within(quote).getByText("Supply to Earn")).toBeTruthy();
    expect(within(collateral).getByText("Supply to Borrow")).toBeTruthy();
    expect(
      within(quote)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["USDC10 USDC", "HORSE12.5 HORSE"]);
    expect(within(collateral).getByRole("option").textContent).toBe("HYPE2.666756 HYPE");
    // 分组顺序：Quote 组在 DOM 中先于 Collateral 组。
    expect(
      quote.compareDocumentPosition(collateral) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("标题随选中资产 Role 切换：Collateral ⇒ Supply to Borrow", () => {
    const { select } = renderDialog();
    expect(screen.getByTestId("supply-dialog-title").textContent).toBe("Supply to Earn");
    select(HYPE);
    expect(screen.getByTestId("supply-dialog-title").textContent).toBe("Supply to Borrow");
    expect(screen.getByTestId("supply-max").textContent).toBe("MAX: 2.66675600 HYPE");
  });

  it("无副标题；资产字段带可见 Supply 标签，Collateral 分组下与标题语义不矛盾", () => {
    const { select } = renderDialog();
    expect(screen.queryByText(/Select an asset and amount/)).toBeNull();
    const assetField = screen.getByRole("combobox", { name: "Supply asset" });
    expect(screen.getByLabelText("Supply")).toBe(assetField);

    select(HYPE);
    expect(screen.getByTestId("supply-dialog-title").textContent).toBe("Supply to Borrow");
    expect(screen.getByText("Supply", { selector: "label" }).textContent).toBe("Supply");
    expect(screen.queryByText(/Select an asset and amount/)).toBeNull();
  });

  it("MAX 回填截断后的余额但提交 full，手输同值仍提交 exact canonical string", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    renderDialog({ available: new BigNumber("531.13503119"), actions: mutation({ submit }) });

    await user.click(screen.getByTestId("supply-max"));
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("531.13503119");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "full" },
    });
    expect(presented).toHaveLength(1);

    await user.clear(screen.getByPlaceholderText("Amount"));
    await user.type(screen.getByPlaceholderText("Amount"), "0531.135031190");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(submit).toHaveBeenLastCalledWith({
      token: USDC,
      asset: "USDC",
      intent: { kind: "exact", amount: "531.13503119" },
    });
  });

  it("金额 > MAX ⇒ 按钮变 Insufficient Funds 并禁用，不另显示错误行", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    renderDialog({ actions: mutation({ submit }) });

    await user.type(screen.getByPlaceholderText("Amount"), "11");
    const button = screen.getByRole("button", { name: "Insufficient Funds" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["", "abc", "0"])("非法 exact %s ⇒ Confirm 禁用、零提交、无错误行", async (amount) => {
    const user = userEvent.setup();
    const submit = vi.fn(() => Promise.resolve(lendingReceipt("lending.supplied")));
    renderDialog({ actions: mutation({ submit }) });

    if (amount !== "") await user.type(screen.getByPlaceholderText("Amount"), amount);
    const button = screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("超精度按键静默拒绝：多余小数位不上屏，无可见错误，仅 sr-only 播报（ADR-0140 决策 3/6）", async () => {
    const user = userEvent.setup();
    renderDialog();

    const input = screen.getByPlaceholderText<HTMLInputElement>("Amount");
    await user.type(input, "1.000000001");

    expect(input.value).toBe("1.00000000");
    expect(screen.queryByRole("alert")).toBeNull();
    const field = input.closest('[data-slot="field"]') as HTMLElement;
    expect(within(field).getByRole("status").textContent).not.toBe("");
  });

  it("换资产清空金额与上次结果", async () => {
    const user = userEvent.setup();
    const onSelectToken = vi.fn();
    const reset = vi.fn();
    renderDialog({
      actions: mutation({
        reset,
        lastReceipt: lendingReceipt("lending.rejected", { error: "Rejected" }),
      }),
      onSelectToken,
    });

    await user.type(screen.getByPlaceholderText("Amount"), "5");
    reset.mockClear();
    openAssetMenu();
    await user.click(screen.getByRole("option", { name: /^HORSE/ }));

    expect(onSelectToken).toHaveBeenCalledWith(HORSE);
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("");
    expect(reset).toHaveBeenCalledOnce();
  });

  it("pending 禁止重复 Confirm 与关闭", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog({ actions: mutation({ isPending: true }), onOpenChange });

    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("balance unknown：MAX 显示占位并禁用，Confirm 禁用", async () => {
    const user = userEvent.setup();
    renderDialog({ available: undefined });

    expect(screen.getByTestId("supply-max").textContent).toBe("MAX: -- USDC");
    expect((screen.getByTestId("supply-max") as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("被拒：回执交 presenter、留窗，内联同一句（已知 HL 原因走本地化映射，未知原因透出原文）", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const rejected = lendingReceipt("lending.rejected", {
      operation: "supply",
      token: "USDC",
      error: "Borrow/Lend error: Exceeded cap",
    });
    renderDialog({
      actions: mutation({
        lastReceipt: lendingReceipt("lending.rejected", {
          error: "Borrow/Lend error: Too many operations",
        }),
        submit: vi.fn(() => Promise.resolve(rejected)),
      }),
      onSuccess,
    });

    expect(screen.getByRole("alert").textContent).toBe(
      "Too many Earn actions. Try again in about a minute.",
    );
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(presented).toEqual([{ receipt: rejected, message: "Borrow/Lend error: Exceeded cap" }]);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("受理：presenter 出 Supplied {token} 并关窗（onSuccess）；受理回执不内联", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const accepted = lendingReceipt("lending.supplied", { operation: "supply", token: "USDC" });
    renderDialog({
      actions: mutation({
        lastReceipt: accepted,
        submit: vi.fn(() => Promise.resolve(accepted)),
      }),
      onSuccess,
    });

    expect(screen.queryByRole("alert")).toBeNull();
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(presented.map((entry) => entry.message)).toEqual(["Supplied USDC"]);
    expect(onSuccess).toHaveBeenCalledWith("USDC");
  });

  it("受理但回读失败：同样关窗，文案带「余额可能过期」", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const receipt = lendingReceipt("lending.refreshFailed", { operation: "supply", token: "USDC" });
    renderDialog({
      actions: mutation({ submit: vi.fn(() => Promise.resolve(receipt)) }),
      onSuccess,
    });

    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(presented.map((entry) => entry.message)).toEqual([
      "Supplied USDC. Balances could not be refreshed and may be out of date.",
    ]);
    expect(onSuccess).toHaveBeenCalledWith("USDC");
  });

  it("账户级回读挡板（上一笔受理后回读失败，重开弹窗仍在）：Confirm 锁住，Retry 走 retryRefresh", async () => {
    const user = userEvent.setup();
    const retryRefresh = vi.fn(() => Promise.resolve(true));
    renderDialog({
      actions: mutation({ canSubmit: false, refreshBlocked: true, retryRefresh }),
    });

    expect(screen.getByTestId("lending-refresh-blocked").textContent).toContain(
      "Balances could not be refreshed and may be out of date.",
    );
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.click(screen.getByTestId("lending-refresh-retry"));
    expect(retryRefresh).toHaveBeenCalledOnce();
  });

  it("结果不明：留窗、内联核实提示、Confirm 锁住", () => {
    renderDialog({
      actions: mutation({
        awaitingConfirmation: true,
        lastReceipt: lendingReceipt("lending.unconfirmed", { operation: "supply", token: "USDC" }),
      }),
    });

    expect(screen.getByRole("alert").textContent).toBe(
      "Supply status is unknown. Check authoritative balances.",
    );
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("身份切换后旧 ack 只落 previous-account 提示，不关闭新 session", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    renderDialog({ isCurrentSession: () => false, onSuccess });

    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(presented.map((entry) => entry.message)).toEqual([
      "Supply for the previous account completed. Check authoritative balances.",
    ]);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

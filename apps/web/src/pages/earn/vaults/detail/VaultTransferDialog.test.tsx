// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";
import type { VaultDetail, VaultFollowerState } from "@sigla/vaults";

import { act, cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { VaultTransferDialog } from "./VaultTransferDialog";

const followerState: VaultFollowerState = {
  user: "0x0000000000000000000000000000000000000003",
  vaultEquityUsd: "4.999",
  pnlUsd: "-0.001",
  allTimePnlUsd: "-0.001",
  daysFollowing: 0,
  vaultEntryTime: 1,
  // 已过期（不在锁定期内）：本 fixture 的既有用例只覆盖 MAX/校验，锁定期专项见下方独立 describe。
  lockupUntil: 1,
};

const detail: VaultDetail = {
  id: "0x0000000000000000000000000000000000000001",
  name: "Test Vault",
  symbol: "TV",
  kind: "user",
  status: "open",
  leader: "0x0000000000000000000000000000000000000002",
  description: "",
  aprPct: "0",
  tvlUsd: "1000",
  yourDepositUsd: "5",
  ageDays: 1,
  snapshot: {},
  portfolio: [],
  followerState,
  followers: [],
  leaderFractionPct: "0",
  leaderCommissionPct: "0",
  maxDistributableUsd: "0",
  maxWithdrawableUsd: "0",
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
  relationship: "normal",
  parentVaultAddress: null,
  componentVaultAddresses: [],
};

describe("VaultTransferDialog", () => {
  beforeEach(() => setHideBalances(false));
  afterEach(() => {
    cleanup();
    setHideBalances(false);
  });

  it("窄屏沿768边界贴底，宽屏保原语居中并保留关闭入口", () => {
    render(
      <VaultTransferDialog
        mode="deposit"
        detail={detail}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={() => undefined}
        onClose={() => undefined}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Deposit" });
    // jsdom不做响应式布局；这里证调用原语的边界契约，真实740/768几何由闭网旅程验证。
    for (const rule of [
      "sm:max-md:inset-x-0",
      "sm:max-md:top-auto",
      "sm:max-md:bottom-0",
      "sm:max-md:max-w-none",
      "sm:max-md:translate-x-0",
      "sm:max-md:translate-y-0",
    ])
      expect(dialog.classList.contains(rule)).toBe(true);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it.each([
    ["100000000", "4.99", "5"],
    ["100000001", "9.99", "10"],
  ])("day账户价值%s：Deposit低于最低额不提交，等于放行", (accountValue, below, minimum) => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="deposit"
        onClose={() => undefined}
        detail={{
          ...detail,
          portfolio: [
            {
              range: "day",
              accountValueHistory: [{ timestamp: 1, value: accountValue! }],
              pnlHistory: [],
              volumeUsd: "0",
            },
          ],
        }}
        availableDepositUsdc={new BigNumber("100")}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
      />,
    );
    const input = screen.getByLabelText("Amount");
    fireEvent.change(input, { target: { value: below } });
    expect(screen.getByText(`Minimum deposit is ${minimum} USDC.`)).toBeTruthy();
    const submit = screen.getAllByRole("button", { name: "Deposit" }).at(-1);
    if (!submit) throw new Error("Missing Deposit submit");
    expect(submit).toHaveProperty("disabled", true);
    fireEvent.click(submit);
    expect(onTransfer).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: minimum } });
    expect(submit).toHaveProperty("disabled", false);
    fireEvent.click(submit);
    expect(onTransfer).toHaveBeenCalledWith({
      vaultAddress: detail.id,
      isDeposit: true,
      usd: minimum,
    });
  });

  it.each(["Deposit", "Withdraw"] as const)(
    "%s：逐键清洗、两位闸与块插入拒绝，MAX 仍可提交",
    async (mode) => {
      const user = userEvent.setup();
      const onTransfer = vi.fn();
      render(
        <VaultTransferDialog
          mode={mode === "Deposit" ? "deposit" : "withdraw"}
          onClose={() => undefined}
          detail={detail}
          availableDepositUsdc={new BigNumber("2000.999")}
          isTransferPending={false}
          isTransferUnconfirmed={false}
          onTransfer={onTransfer}
        />,
      );

      const input = screen.getByLabelText("Amount");
      for (const [raw, expected] of [
        ["a-,", ""],
        ["1.2.3", "1.23"],
        ["1e3", "13"],
        ["1.123456789", "1.12"],
        ["0.001", "0.00"],
      ]) {
        await user.clear(input);
        await user.type(input, raw!);
        expect(input).toHaveProperty("value", expected);
      }
      expect(screen.getAllByRole("button", { name: mode }).at(-1)).toHaveProperty("disabled", true);
      expect(screen.getByRole("status").className).toContain("sr-only");
      expect(screen.getByRole("status").textContent).toContain("Invalid value");
      await user.clear(input);
      await user.type(input, "1.23");
      const previousInvalid = input.getAttribute("aria-invalid");
      for (const raw of ["1,000.5abc", "-5", " 12 "]) {
        fireEvent.change(input, { target: { value: raw } });
        expect(input).toHaveProperty("value", "1.23");
        expect(input.getAttribute("aria-invalid")).toBe(previousInvalid);
      }
      fireEvent.change(input, { target: { value: "1,000" } });
      expect(input).toHaveProperty("value", "1000");
      await user.click(screen.getByRole("button", { name: "MAX" }));
      expect(input).toHaveProperty("value", mode === "Deposit" ? "2000.99" : "4.99");
      const submit = screen.getAllByRole("button", { name: mode }).at(-1);
      if (!submit) throw new Error("Missing transfer submit button");
      expect(submit).toHaveProperty("disabled", false);
      await user.click(submit);
      expect(onTransfer).toHaveBeenCalledWith({
        vaultAddress: detail.id,
        isDeposit: mode === "Deposit",
        usd: mode === "Deposit" ? "2000.99" : "4.99",
      });
    },
  );

  it("Deposit MAX 使用 perp USDC 可用额并提交 deposit intent", () => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="deposit"
        onClose={() => undefined}
        detail={detail}
        availableDepositUsdc={new BigNumber("535.699")}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
      />,
    );

    expect(screen.getByRole("button", { name: "MAX" }).textContent).toBe("MAX: 535.69 USDC");
    fireEvent.click(screen.getByRole("button", { name: "MAX" }));

    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("535.69");
    const submit = screen.getAllByRole("button", { name: "Deposit" }).at(-1)!;
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    expect(onTransfer).toHaveBeenCalledWith({
      vaultAddress: detail.id,
      isDeposit: true,
      usd: "535.69",
    });
  });

  it("Withdraw MAX 使用当前 vault equity，不受 lockupUntil 钳制", () => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="withdraw"
        onClose={() => undefined}
        detail={detail}
        availableDepositUsdc={new BigNumber("535.699")}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "MAX" }));

    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("4.99");
    const submit = screen.getAllByRole("button", { name: "Withdraw" }).at(-1)!;
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    expect(onTransfer).toHaveBeenCalledWith({
      vaultAddress: detail.id,
      isDeposit: false,
      usd: "4.99",
    });
  });

  it.each([
    ["Hyperliquidity Provider (HLP)", "protocol", "4 days", "HLP"],
    ["HighVoltage", "user", "1 day", "HighVoltage"],
  ] as const)(
    "Deposit %s 使用真实锁定期和票面完整风险全文，不含旧表单辅助行",
    (name, kind, lockup, shortName) => {
      render(
        <VaultTransferDialog
          mode="deposit"
          detail={{ ...detail, name, kind }}
          availableDepositUsdc={new BigNumber("10066.389")}
          isTransferPending={false}
          isTransferUnconfirmed={false}
          onTransfer={() => undefined}
          onClose={() => undefined}
        />,
      );
      expect(
        screen.getByText(`Deposit funds to ${name}. The deposit lock-up period is ${lockup}.`),
      ).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toBe(
        `The ${shortName} vault uses active trading strategies that carry risk. Returns are not guaranteed, and you may lose some or all of your deposit. There is no compensation in case of loss. By continuing, you confirm that you understand and accept these risks.`,
      );
      expect(screen.getByRole("button", { name: "MAX" }).textContent).toBe("MAX: 10,066.38 USDC");
      expect(screen.getByPlaceholderText("Amount")).toBeTruthy();
      for (const label of ["Est. APR", "Lockup", "Leader commission"])
        expect(screen.queryByText(label)).toBeNull();
    },
  );

  it.each(["0", "0.000333"])("Withdraw MAX 原权益%s量化为0时回填空串，不能提交", (equity) => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="withdraw"
        detail={{ ...detail, followerState: { ...followerState, vaultEquityUsd: equity } }}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
        onClose={() => undefined}
      />,
    );
    const maximum = screen.getByRole("button", { name: "MAX" });
    expect(maximum.textContent).toBe("MAX: 0.00 USDC");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    fireEvent.click(maximum);
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "");
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Hide Balances遮MAX展示，真实MAX回填与Intent精度不丢", () => {
    setHideBalances(true);
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="deposit"
        detail={detail}
        availableDepositUsdc={new BigNumber("535.699")}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "MAX" }).textContent).toBe(
      `MAX: ${BALANCE_MASK} USDC`,
    );
    fireEvent.click(screen.getByRole("button", { name: "MAX" }));
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "535.69");
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).toHaveBeenCalledWith({
      vaultAddress: detail.id,
      isDeposit: true,
      usd: "535.69",
    });
  });

  it("结果未确认：合法金额下提交仍禁用并给出核对提示，不能一键重发", () => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="deposit"
        detail={detail}
        availableDepositUsdc={new BigNumber("100")}
        isTransferPending={false}
        isTransferUnconfirmed
        onTransfer={onTransfer}
        onClose={() => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
    expect(screen.getByTestId("unconfirmed-write-notice").textContent).toMatch(
      /^Result not confirmed\./,
    );
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).not.toHaveBeenCalled();
  });

  it("未知容量、超额、pending与打开后禁存都不能发Intent，pending/禁存保留输入", () => {
    const onTransfer = vi.fn();
    const props = {
      mode: "deposit" as const,
      detail,
      isTransferPending: false,
      isTransferUnconfirmed: false,
      onTransfer,
      onClose: () => undefined,
    };
    const { rerender } = render(<VaultTransferDialog {...props} availableDepositUsdc={null} />);
    expect(screen.getByRole("button", { name: "MAX" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "MAX" }).textContent).toBe("MAX: -- USDC");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    rerender(<VaultTransferDialog {...props} availableDepositUsdc={new BigNumber("100")} />);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "100.01" } });
    expect(screen.getByText("Amount exceeds available balance.")).toBeTruthy();
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "100" } });
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", false);
    rerender(
      <VaultTransferDialog
        {...props}
        availableDepositUsdc={new BigNumber("100")}
        isTransferPending
        isTransferUnconfirmed={false}
      />,
    );
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "100");
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    rerender(
      <VaultTransferDialog
        {...props}
        availableDepositUsdc={new BigNumber("100")}
        detail={{ ...detail, allowDeposits: false }}
      />,
    );
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "100");
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).not.toHaveBeenCalled();
  });
});

describe("VaultTransferDialog Withdraw 锁定期（SIGLA-1259）", () => {
  afterEach(() => vi.useRealTimers());

  it("锁定期内置灰并给出可解锁时间，到期后自动恢复，不用重开弹窗", () => {
    const START = 1_700_000_000_000;
    vi.useFakeTimers({ now: START });
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="withdraw"
        detail={{ ...detail, followerState: { ...followerState, lockupUntil: START + 5_000 } }}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
        onClose={() => undefined}
      />,
    );

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    expect(screen.getByTestId("vault-transfer-lockup-warning").textContent).toContain(
      "Withdrawals are disabled for a lockup period after each deposit.",
    );
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(6_000);
    });

    expect(screen.queryByTestId("vault-transfer-lockup-warning")).toBeNull();
    expect(screen.getByTestId("vault-transfer-submit")).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).toHaveBeenCalledWith({
      vaultAddress: detail.id,
      isDeposit: false,
      usd: "1",
    });
  });

  it("未存款（followerState null）不出告警", () => {
    render(
      <VaultTransferDialog
        mode="withdraw"
        detail={{ ...detail, followerState: null }}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.queryByTestId("vault-transfer-lockup-warning")).toBeNull();
  });

  it("Deposit 模式不受锁定期影响", () => {
    const onTransfer = vi.fn();
    render(
      <VaultTransferDialog
        mode="deposit"
        detail={{
          ...detail,
          followerState: { ...followerState, lockupUntil: Date.now() + 999_999_999 },
        }}
        availableDepositUsdc={new BigNumber("100")}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransfer={onTransfer}
        onClose={() => undefined}
      />,
    );
    expect(screen.queryByTestId("vault-transfer-lockup-warning")).toBeNull();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("vault-transfer-submit"));
    expect(onTransfer).toHaveBeenCalled();
  });
});

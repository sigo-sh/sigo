// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { AccountSummary, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";

import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { CreateVaultDialog } from "./CreateVaultDialog";

const mocks = vi.hoisted(() => ({
  createVault: vi.fn(),
  navigate: vi.fn(),
  loading: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("sonner", () => ({
  toast: { loading: mocks.loading, success: mocks.success, error: mocks.error },
}));

const createdAddress = asAddress("0x2222222222222222222222222222222222222222");
const MASTER = asAddress("0x0000000000000000000000000000000000000001");
/** HL `userAbstraction` 回包；`undefined` = 一直未返回（mode 未知）。 */
let accountMode: AccountAbstractionMode | undefined;
/** 写后回读 = `invalidateQueries({ queryKey: ["vaults"] })`（真 `useRefreshVaultReads`）。 */
let invalidateQueries: MockInstance<QueryClient["invalidateQueries"]>;
/** perps 账户摘要摆设：真 `useAccountSummary` 经 fake perps runtime 读回。 */
let accountSummary: AccountSummary;

/**
 * 真 `useMasterAddress` / `useAccountMode` / `useCreateVault` 跑在 TestAccountProvider 摆的会话与 signer 上；
 * 真 `useAccountSummary` 跑在 fake perps runtime 上。
 */
async function render(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  invalidateQueries = vi.spyOn(client, "invalidateQueries");
  const mode = accountMode;
  const result = renderWithI18n(
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ accountSummary }))]}
      >
        <TestAccountProvider
          account={MASTER}
          signer={createTestTradingSigner({
            accountAddress: MASTER,
            exchange: { createVault: mocks.createVault },
          })}
          accountMode={{
            info: {
              userAbstraction: () =>
                mode === undefined ? new Promise(() => undefined) : Promise.resolve(mode),
            },
          }}
        >
          {ui}
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  // 账户 mode 读是异步的：已知 mode 时等可用余额落定。
  if (mode !== undefined) await screen.findByText(/Available balance in account: \d/);
  return result;
}

/** 写后回读触发次数。 */
function refreshCalls(): number {
  return invalidateQueries.mock.calls.filter(([filters]) => {
    const key = (filters as { queryKey?: readonly unknown[] } | undefined)?.queryKey;
    return key?.length === 1 && key[0] === "vaults";
  }).length;
}

function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Vault name"), { target: { value: "  Alpha  " } });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "  Momentum strategy  " },
  });
  fireEvent.change(screen.getByLabelText("Initial deposit (USDC)"), { target: { value: "100" } });
}

describe("CreateVaultDialog", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  beforeEach(() => {
    mocks.createVault.mockReset().mockResolvedValue({ response: { data: createdAddress } });
    mocks.loading.mockReturnValue("creation-toast");
    accountMode = "unifiedAccount";
    accountSummary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000001"),
      accountValue: "1000",
      totalMarginUsed: "0",
      withdrawable: "10600.00999",
      spotUsdcTotal: "10101.216999",
      spotUsdcHold: "1.211136",
      positions: [],
    });
  });

  it("展示官方 Vault 创建要求、实时余额与醒目的 fee 不退警告", async () => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);

    expect(screen.getByText("Available balance in account: 10,100.00 USDC")).toBeTruthy();
    expect(screen.getByText("Deposit a minimum of 100 USDC from your account.")).toBeTruthy();
    expect(
      screen.getByText(
        "As the leader, you must maintain at least 5% of the liquidity in the vault.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Leaders receive a 10% profit share.")).toBeTruthy();
    expect(
      screen.getByText("The vault name and description are permanent and cannot be changed."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "The vault creation fee is 10,000 USDC. This fee is not refunded even if you close the vault.",
      ),
    ).toBeTruthy();
  });

  it("初始入金低于 100 USDC 时禁用提交并说明原因", async () => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);

    fireEvent.change(screen.getByLabelText("Initial deposit (USDC)"), {
      target: { value: "99.99" },
    });

    expect(screen.getByText("Initial deposit must be at least 100 USDC.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create Vault" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("余额不足以覆盖实际入金与 fee 时禁用提交并给出所需余额", async () => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);

    fireEvent.change(screen.getByLabelText("Initial deposit (USDC)"), {
      target: { value: "100.01" },
    });

    expect(
      screen.getByText("You need 10,100.01 USDC available to cover the deposit and creation fee."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create Vault" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("Initial deposit 逐键清洗、两位闸与块插入拒绝", async () => {
    const user = userEvent.setup();
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    const input = screen.getByLabelText("Initial deposit (USDC)");

    for (const [raw, expected] of [
      ["a-,", ""],
      ["1.2.3", "1.23"],
      ["1e3", "13"],
      ["1.123456789", "1.12"],
    ] as const) {
      await user.clear(input);
      await user.type(input, raw);
      expect(input).toHaveProperty("value", expected);
    }

    await user.clear(input);
    await user.type(input, "1.23");
    for (const raw of ["1,000.5abc", "-5", " 100 "]) {
      fireEvent.change(input, { target: { value: raw } });
      expect(input).toHaveProperty("value", "1.23");
    }
    fireEvent.change(input, { target: { value: "1,000" } });
    expect(input).toHaveProperty("value", "1000");
  });

  it("余额恰好覆盖最低入金与 fee 时通过提交前置校验", async () => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    fillValidForm();

    expect(
      (screen.getByRole("button", { name: "Create Vault" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "%s 的创建余额只取 perp withdrawable 并 floor 两位",
    async (mode) => {
      accountMode = mode;
      await render(<CreateVaultDialog open onOpenChange={() => undefined} />);

      expect(screen.getByText("Available balance in account: 10,600.00 USDC")).toBeTruthy();
    },
  );

  it("portfolioMargin 使用与 unified 相同的 spot 可转出额", async () => {
    accountMode = "portfolioMargin";
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);

    expect(screen.getByText("Available balance in account: 10,100.00 USDC")).toBeTruthy();
  });

  it("mode 未知时显示占位，手填有效入金也不能提交", async () => {
    accountMode = undefined;
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Initial deposit (USDC)"), { target: { value: "100" } });

    expect(screen.getByText("Available balance in account: -- USDC")).toBeTruthy();
    expect(screen.getByText("Available balance is unavailable.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Vault" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it.each([
    ["Vault name", "ab", "The name has 2 characters, which is less than the minimum of 3."],
    [
      "Vault name",
      "x".repeat(51),
      "The name has 51 characters, which is greater than the limit of 50.",
    ],
    [
      "Description",
      "short",
      "The description has 5 characters, which is less than the minimum of 10.",
    ],
    [
      "Description",
      "x".repeat(251),
      "The description is 251 characters, which is greater than the limit of 250.",
    ],
  ])("%s 即时说明计数，允许超打但禁止提交", async (label, value, error) => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    fillValidForm();
    const input = screen.getByLabelText(label);
    fireEvent.change(input, { target: { value } });
    expect(screen.getByText(error)).toBeTruthy();
    expect(input.hasAttribute("maxlength")).toBe(false);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("button", { name: "Create Vault" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("文本上限恰好允许，trim 后仍不足下限不能提交", async () => {
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Vault name"), { target: { value: "x".repeat(50) } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "x".repeat(250) } });
    expect(screen.getByRole("button", { name: "Create Vault" }).hasAttribute("disabled")).toBe(
      false,
    );
    fireEvent.change(screen.getByLabelText("Vault name"), { target: { value: "  ab  " } });
    expect(
      screen.getByText("The name has 2 characters, which is less than the minimum of 3."),
    ).toBeTruthy();
  });

  it("创建成功使用新地址关闭、刷新并跳转，反馈经过真实 submitToast", async () => {
    const onOpenChange = vi.fn();
    await render(<CreateVaultDialog open onOpenChange={onOpenChange} />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create Vault" }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(`/vaults/${createdAddress}`));
    expect(mocks.createVault).toHaveBeenCalledWith({
      name: "Alpha",
      description: "Momentum strategy",
      initialUsd: 100_000_000,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(refreshCalls()).toBe(1);
    expect(mocks.loading).toHaveBeenCalledWith("Creating vault…");
    expect(mocks.success).toHaveBeenCalledWith("Vault created", { id: "creation-toast" });
  });

  it("pending 禁输入与取消，重复 form submit 只创建一次", async () => {
    let resolve: ((result: { response: { data: string } }) => void) | undefined;
    mocks.createVault.mockReturnValue(
      new Promise<{ response: { data: string } }>((done) => {
        resolve = done;
      }),
    );
    await render(<CreateVaultDialog open onOpenChange={() => undefined} />);
    fillValidForm();
    const button = screen.getByRole("button", { name: "Create Vault" });
    const form = button.closest("form");
    if (!form) throw new Error("创建表单不存在");
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.createVault).toHaveBeenCalledTimes(1));
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("Vault name").hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("Description").hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("Initial deposit (USDC)").hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    await act(() => resolve?.({ response: { data: createdAddress } }));
  });

  it("L1 拒绝保留表单和原输入，显示实际原因并重新允许提交", async () => {
    mocks.createVault.mockRejectedValue(new Error("Insufficient balance to create vault"));
    const onOpenChange = vi.fn();
    await render(<CreateVaultDialog open onOpenChange={onOpenChange} />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create Vault" }));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Insufficient balance to create vault", {
        id: "creation-toast",
      }),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(refreshCalls()).toBe(0);
    expect((screen.getByLabelText("Vault name") as HTMLInputElement).value).toBe("  Alpha  ");
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe(
      "  Momentum strategy  ",
    );
    expect((screen.getByLabelText("Initial deposit (USDC)") as HTMLInputElement).value).toBe("100");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create Vault" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
  });
  it("点击遮罩会关闭弹窗", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    await render(<CreateVaultDialog open onOpenChange={onOpenChange} />);

    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

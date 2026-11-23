// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { AccountSummary, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { vaultsRuntimeSlot, type VaultDetail } from "@sigla/vaults";
import {
  createTestVaultsRuntime,
  type TestVaultsRead,
  type TestVaultsRuntime,
} from "@sigla/vaults/testing";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { VaultDetailPage } from "./VaultDetailPage";

vi.mock("./VaultDetailTables", () => ({
  VaultDetailTables: () => <div data-testid="vault-detail-tables" />,
}));

const mocks = vi.hoisted(() => ({
  vaultTransfer: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: async ({ run }: { readonly run: () => Promise<unknown> }) => await run(),
}));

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
  yourDepositUsd: "0",
  ageDays: 1,
  snapshot: {},
  portfolio: [],
  followerState: null,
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

const MASTER = asAddress("0x0000000000000000000000000000000000000003");
/** HL `userAbstraction` 回包；`undefined` = 一直未返回（mode 未知）。 */
let accountMode: AccountAbstractionMode | undefined;
/** perps 账户摘要摆设：真 `useAccountSummary` 经 fake perps runtime 读回。 */
let accountSummary: AccountSummary;

/**
 * 真 `useVaultDetail` / `useVaultTransfer` 跑在 fake vaults runtime 上，真 `useAccountSummary` 跑在 fake perps runtime 上；会话、signer 与账户 mode
 * 由 TestAccountProvider 摆（signer 的 `vaultTransfer` 是替身）。
 */
async function render(details: TestVaultsRead<readonly VaultDetail[]> = [detail]) {
  const runtime = createTestVaultsRuntime({ details });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mode = accountMode;
  renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(vaultsRuntimeSlot, runtime),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ accountSummary })),
        ]}
      >
        <TestAccountProvider
          account={MASTER}
          signer={createTestTradingSigner({
            accountAddress: MASTER,
            exchange: { vaultTransfer: mocks.vaultTransfer },
          })}
          accountMode={{
            info: {
              userAbstraction: () =>
                mode === undefined ? new Promise(() => undefined) : Promise.resolve(mode),
            },
          }}
        >
          <VaultDetailPage vaultId={detail.id} onBack={() => undefined} />
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  return runtime;
}

/** 详情读回后打开 Deposit；已知 mode 时等 MAX 落定。 */
async function openDeposit(): Promise<void> {
  fireEvent.click(await screen.findByTestId("vault-deposit-open"));
  if (accountMode !== undefined) {
    await waitFor(() =>
      expect(screen.getByTestId("vault-transfer-max").hasAttribute("disabled")).toBe(false),
    );
  }
}

describe("VaultDetailPage", () => {
  beforeEach(() => {
    accountMode = "unifiedAccount";
    accountSummary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000003"),
      accountValue: "1000",
      totalMarginUsed: "0",
      withdrawable: "535.699",
      spotUsdcTotal: "10067.59558639",
      spotUsdcHold: "1.211136",
      positions: [],
    });
  });

  afterEach(() => {
    cleanup();
    mocks.vaultTransfer.mockClear();
  });

  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "%s 按 spot 可转额装配 Deposit MAX 并提交",
    async (mode) => {
      accountMode = mode;
      const runtime = await render();
      const ledgerHistory = vi.spyOn(runtime.info, "getVaultLedgerHistory");
      await openDeposit();

      fireEvent.click(screen.getByRole("button", { name: "MAX" }));
      // web 详情页不读个人业绩（个人业绩读 = 出入金账本）。
      expect(ledgerHistory).not.toHaveBeenCalled();
      const submit = screen.getAllByRole("button", { name: "Deposit" }).at(-1)!;
      fireEvent.click(submit);

      await waitFor(() => {
        expect(mocks.vaultTransfer).toHaveBeenCalledWith({
          vaultAddress: detail.id,
          isDeposit: true,
          usd: 10_066_380_000,
        });
      });
    },
  );

  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "%s 的 Deposit 只取 perp withdrawable",
    async (mode) => {
      accountMode = mode;
      await render();
      await openDeposit();
      fireEvent.click(screen.getByTestId("vault-transfer-max"));
      fireEvent.click(screen.getByTestId("vault-transfer-submit"));

      await waitFor(() =>
        expect(mocks.vaultTransfer).toHaveBeenCalledWith({
          vaultAddress: detail.id,
          isDeposit: true,
          usd: 535_690_000,
        }),
      );
    },
  );

  it("mode 未知时占位，禁用 MAX 和手填提交", async () => {
    accountMode = undefined;
    await render();
    await openDeposit();

    expect(screen.getByTestId("vault-transfer-max").textContent).toBe("MAX: -- USDC");
    expect(screen.getByTestId("vault-transfer-max").hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByTestId("vault-transfer-amount"), { target: { value: "5" } });
    expect(screen.getByTestId("vault-transfer-submit").hasAttribute("disabled")).toBe(true);
  });

  it("unified 的 hold 未知时不回退交易可用额，保持占位和禁用 MAX", async () => {
    accountSummary = new AccountSummary({
      address: asAddress("0x0000000000000000000000000000000000000003"),
      accountValue: "1000",
      totalMarginUsed: "0",
      withdrawable: "535.699",
      spotUsdcTotal: "10000",
      positions: [],
    });
    await render();
    fireEvent.click(await screen.findByTestId("vault-deposit-open"));

    expect(screen.getByTestId("vault-transfer-max").textContent).toBe("MAX: -- USDC");
    expect(screen.getByTestId("vault-transfer-max").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("vault-transfer-submit").hasAttribute("disabled")).toBe(true);
  });

  it("详情请求失败时显示数据不可用和 Retry，不伪装成 not found", async () => {
    const runtime = await render(new Error("vaultDetails unavailable"));
    const getVaultDetails = vi.spyOn(runtime.info, "getVaultDetails");

    expect(await screen.findByText("Vault data unavailable")).toBeDefined();
    expect(screen.queryByText("Vault not found")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(getVaultDetails).toHaveBeenCalledOnce());
  });

  it("详情请求成功返回 null 时才显示 not found", async () => {
    await render([]);

    expect(await screen.findByText("Vault not found")).toBeDefined();
    expect(screen.queryByText("Vault data unavailable")).toBeNull();
  });
});

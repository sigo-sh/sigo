// @vitest-environment jsdom
// 弹窗装配测试：staking / spot 走真 hook + fake runtime（ADR-0323 §5），会话经 `TestAccountProvider` 摆；
// 断言「spot 不足部分先 cDeposit 再委托」的编排、Unstake 以委托量为上限、1 天锁定拦提交。
// toast 桩掉；协议 payload 的换算由 staking 内核测试覆盖，这里只看 HL 写口收到的 wei。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { stakingRuntimeSlot, type Delegation, type Validator } from "@sigla/staking";
import { createTestStakingRuntime } from "@sigla/staking/testing";

import { cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { PortfolioStakeDialog } from "./PortfolioStakeDialog";

const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
const VALIDATOR = "0x00000000000000000000000000000000000000a1" as Address;
const VALIDATORS: Validator[] = [
  {
    address: VALIDATOR,
    signer: VALIDATOR,
    name: "Sigla Node",
    description: "",
    commissionPct: "3",
    stakeHype: "1000",
    isActive: true,
    isJailed: false,
    unjailableAfterMs: null,
    nRecentBlocks: 1,
    stats: { week: { predictedApr: "0.0231", uptimeFraction: "1", nSamples: 7 } },
  },
];
const calls = vi.hoisted(() => ({
  order: [] as string[],
  transfer: [] as unknown[],
  delegate: [] as unknown[],
}));
const staking = vi.hoisted(() => ({
  delegations: [] as Delegation[],
}));

vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: async (options: { readonly run: () => Promise<unknown> }) => options.run(),
}));

/** spot 侧 HYPE（HyperEVM gas token）可动用 5；staking 闲置 1。 */
function renderDialog(custody: "local" | "phone" = "local") {
  const spot = createTestSpotRuntime({
    tokens: [
      {
        name: "HYPE",
        displayName: "HYPE",
        index: 150,
        tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
        szDecimals: 2,
        weiDecimals: 8,
        evmContract: null,
        isHyperEvmNative: true,
      },
    ],
    balances: [{ coin: "HYPE", token: 150, total: "5", hold: "0", entryNtl: "0" }],
  });
  const stakingRuntime = createTestStakingRuntime({
    validators: VALIDATORS,
    overview: () => ({
      delegations: staking.delegations,
      summary: {
        delegatedHype: "0",
        undelegatedHype: "1",
        pendingWithdrawalHype: "0",
        nPendingWithdrawals: 0,
      },
    }),
    exchange: {
      cDeposit: async (params) => {
        calls.order.push("transfer");
        calls.transfer.push(params);
        return { status: "ok" };
      },
      tokenDelegate: async (params) => {
        calls.order.push("delegate");
        calls.delegate.push(params);
        return { status: "ok" };
      },
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TestAccountProvider account={MASTER} custody={custody}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, spot),
            bindRuntime(stakingRuntimeSlot, stakingRuntime),
          ]}
        >
          <PortfolioStakeDialog open onOpenChange={vi.fn()} />
        </RuntimeRegistryProvider>
      </TestAccountProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  calls.order = [];
  calls.transfer = [];
  calls.delegate = [];
  staking.delegations = [];
});

describe("PortfolioStakeDialog", () => {
  it("phone 会话：交接态，无提交钮（SIGLA-1800）", () => {
    renderDialog("phone");
    expect(screen.getByTestId("portfolio-stake-phone-handoff")).toBeTruthy();
    expect(screen.queryByTestId("portfolio-stake-submit")).toBeNull();
  });

  it("Stake：金额超出 staking 闲置时先把差额 cDeposit 进 staking 再委托", async () => {
    const user = userEvent.setup();
    renderDialog();
    // 可用额 = staking 闲置 1 + spot 5
    expect(await screen.findByText("6.00000000 HYPE available")).toBeTruthy();
    await user.type(screen.getByTestId("portfolio-stake-amount"), "3");
    await user.click(screen.getByTestId("portfolio-stake-submit"));
    await waitFor(() => expect(calls.delegate).toHaveLength(1));
    expect(calls.order).toEqual(["transfer", "delegate"]);
    expect(calls.transfer[0]).toEqual({ wei: 200_000_000 });
    expect(calls.delegate[0]).toEqual({
      validator: VALIDATOR,
      wei: 300_000_000,
      isUndelegate: false,
    });
  });

  it("Stake：金额在 staking 闲置内时不发 cDeposit", async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByText("6.00000000 HYPE available");
    await user.type(screen.getByTestId("portfolio-stake-amount"), "0.5");
    await user.click(screen.getByTestId("portfolio-stake-submit"));
    await waitFor(() => expect(calls.delegate).toHaveLength(1));
    expect(calls.transfer).toHaveLength(0);
  });

  it("Unstake：上限是该 validator 的委托量，1 天锁定未到期禁用提交并给出时间", async () => {
    staking.delegations = [
      { validator: VALIDATOR, amountHype: "2", lockedUntilMs: Date.now() + 3_600_000 },
    ];
    const user = userEvent.setup();
    renderDialog();
    await screen.findByText("Sigla Node");
    await user.click(screen.getByRole("tab", { name: "Unstake" }));
    expect(await screen.findByText("2.00000000 HYPE available")).toBeTruthy();
    await user.type(screen.getByTestId("portfolio-stake-amount"), "1");
    expect(screen.getByTestId("staking-lockup-notice")).toBeTruthy();
    expect(screen.getByTestId("portfolio-stake-submit")).toHaveProperty("disabled", true);
  });
});

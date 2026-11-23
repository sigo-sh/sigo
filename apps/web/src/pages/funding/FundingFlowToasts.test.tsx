// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  depositFlowKey,
  depositFlowStore,
  resetFundsStores,
  TestFundsProvider,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { Button } from "@sigla/uikit/ui/button";

import { act, cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";
import {
  useCloseFundingDialog,
  useFundingDialogOpen,
  useOpenDeposit,
  useOpenWithdraw,
} from "@/platform/shell/fundingDialogStore";

import { FundingFlowToasts } from "./FundingFlowToasts";

// 真 `useDepositFlow` / `useWithdrawalFlowView` 读真 Flow store：用例经 store 的 `begin` / `dispatch`
// 把 Flow 推到各相位（生产由提交编排写入），账户由 `TestAccountProvider` 摆。
// 有 Flow 必已登录：登录门直接放行，断言走真 fundingDialogStore。
vi.mock("@/platform/auth", () => ({ useLoginGuardedAction: (action: () => void) => action }));

const ACCOUNT_A = "0x1111111111111111111111111111111111111111" as Address;
const ACCOUNT_B = "0x2222222222222222222222222222222222222222" as Address;
const TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";
const ARB_TX = "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66";
/** 足够让入账中 / 处理中派生为「较慢」、确认中派生为「无法确认」的时长。 */
const HOUR = 3_600_000;

const platform = createTestPlatformRuntime();
const network = platform.network.getCurrentNetwork();

/** HL `userAbstraction` 作答（真 `useAccountMode` 决定入账目的地）。 */
let accountMode = "default";

type DepositIntent = Parameters<ReturnType<typeof depositFlowStore.getState>["begin"]>[1];
type WithdrawalIntent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["begin"]>[1];
type WithdrawalEvent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["dispatch"]>[1];

function depositIntent(overrides: Partial<DepositIntent> = {}): DepositIntent {
  return {
    amount: "1234.5",
    asset: "USDC",
    sourceNetwork: "arbitrum",
    routeId: "legacy-bridge",
    origin: "wallet",
    maxFeeUsdc: "0",
    coreSystemAddress: null,
    ...overrides,
  };
}

const HYPEREVM_DEPOSIT = {
  sourceNetwork: "hyperevm",
  routeId: "hyperevm",
  coreSystemAddress: "0x2000000000000000000000000000000000000000",
} as const;

type DepositStage = "signing" | "crediting" | "slow" | "credited" | "reverted";

/** 摆一条 Deposit Flow 并推到 `stage`（`slow` = 很久以前提交的入账中）。 */
function seedDeposit(
  stage: DepositStage,
  intent: Partial<DepositIntent> = {},
  { account = ACCOUNT_A, creditedAmount = "1234.5" } = {},
) {
  const key = depositFlowKey(network, account);
  const store = depositFlowStore.getState();
  store.begin(key, depositIntent(intent));
  if (stage === "signing") return key;
  store.dispatch(key, {
    type: "submitted",
    txHash: TX,
    submittedAt: stage === "slow" ? Date.now() - HOUR : Date.now(),
  });
  if (stage === "credited") {
    store.dispatch(key, {
      type: "credited",
      credit: { ledgerHash: "0xledger", amount: creditedAmount, time: Date.now() },
    });
  }
  if (stage === "reverted") store.dispatch(key, { type: "sourceReverted" });
  return key;
}

function withdrawalIntent(overrides: Partial<WithdrawalIntent> = {}): WithdrawalIntent {
  return {
    amount: "7",
    asset: "USDC",
    targetNetwork: "arbitrum",
    routeId: "cctp",
    master: ACCOUNT_A,
    destination: ACCOUNT_A,
    maxFeeUsdc: "0.2",
    ...overrides,
  };
}

const HYPEREVM_WITHDRAWAL = {
  routeId: "hyperevm",
  targetNetwork: "hyperevm",
  maxFeeUsdc: "0",
} as const;

/** 摆一条 Withdrawal Flow：`begin` 后依次派发 `events`（`now` 便于把提交时刻摆到过去）。 */
function seedWithdrawal(
  intent: Partial<WithdrawalIntent>,
  events: (now: number) => readonly WithdrawalEvent[],
  account: Address = ACCOUNT_A,
) {
  const key = withdrawalFlowKey(network, account);
  const store = withdrawalFlowStore.getState();
  store.begin(key, withdrawalIntent({ master: account, destination: account, ...intent }));
  for (const event of events(Date.now())) store.dispatch(key, event);
  return key;
}

const accepted = (submittedAt: number, amount = "7"): WithdrawalEvent => ({
  type: "accepted",
  amount,
  signedNonce: String(submittedAt),
  submittedAt,
});
const unconfirmed = (now: number, confirmingSince = now): WithdrawalEvent => ({
  type: "unconfirmed",
  signedNonce: String(now),
  submittedAt: now,
  confirmingSince,
});
const arrival = (amount: string) => ({
  txHash: ARB_TX as `0x${string}`,
  amount,
  time: Date.now(),
  claimKey: ARB_TX,
});

/** 真弹窗 store 的探针：读 deposit / withdraw 弹窗开合，并提供开 / 关入口。 */
function DialogProbe() {
  const open = useFundingDialogOpen("deposit");
  const withdrawOpen = useFundingDialogOpen("withdraw");
  const openDeposit = useOpenDeposit();
  const openWithdraw = useOpenWithdraw();
  const close = useCloseFundingDialog();
  return (
    <div>
      <span data-testid="deposit-dialog-open">{String(open)}</span>
      <span data-testid="withdraw-dialog-open">{String(withdrawOpen)}</span>
      <Button onClick={openDeposit}>probe-open-deposit</Button>
      <Button onClick={openWithdraw}>probe-open-withdraw</Button>
      <Button onClick={close}>probe-close</Button>
    </div>
  );
}

// 不抽成包装组件：React Compiler 会把包装组件的子元素 memo 住，rerender 断言会假绿。
const renderUnderTest = (account: Address = ACCOUNT_A) => (
  <TestAccountProvider
    account={account}
    platform={platform}
    accountMode={{ info: { userAbstraction: () => Promise.resolve(accountMode as never) } }}
  >
    <TestFundsProvider>
      <FundingFlowToasts />
      <DialogProbe />
    </TestFundsProvider>
  </TestAccountProvider>
);

const toast = () => screen.queryByTestId("funding-flow-toast-deposit");
const withdrawToast = () => screen.queryByTestId("funding-flow-toast-withdraw");

beforeEach(() => {
  resetFundsStores();
  accountMode = "default";
});

afterEach(() => {
  act(() => fireEvent.click(screen.getByText("probe-close")));
  cleanup();
  vi.useRealTimers();
  resetFundsStores();
});

describe("FundingFlowToasts — Deposit Flow 角落 toast（ADR-0155）", () => {
  it("没有进行中的 Flow ⇒ 不显示", () => {
    render(renderUnderTest());
    expect(toast()).toBeNull();
  });

  it.each([
    {
      stage: "signing" as const,
      intent: {},
      label: "legacy-bridge",
      creditedAmount: undefined,
      title: "Confirm in your wallet",
      description: "Approve the transfer of 1,234.5 USDC on Arbitrum.",
      tone: "progress",
    },
    {
      stage: "crediting" as const,
      intent: {},
      label: "legacy-bridge",
      creditedAmount: undefined,
      title: "Depositing 1,234.5 USDC…",
      description: "Crediting to Perp account · ~1 min",
      tone: "progress",
    },
    {
      stage: "slow" as const,
      intent: {},
      label: "legacy-bridge",
      creditedAmount: undefined,
      title: "Depositing 1,234.5 USDC…",
      description: "Taking longer than usual",
      tone: "progress",
    },
    {
      stage: "credited" as const,
      intent: { routeId: "cctp" as const, amount: "6", maxFeeUsdc: "0.2" },
      label: "cctp",
      creditedAmount: "5.8",
      title: "5.8 USDC received",
      description: "Ready to trade",
      tone: "success",
    },
    {
      stage: "reverted" as const,
      intent: {},
      label: "legacy-bridge",
      creditedAmount: undefined,
      title: "Deposit failed",
      description: "Transaction reverted on Arbitrum. No funds were moved.",
      tone: "warning",
    },
    {
      stage: "signing" as const,
      intent: HYPEREVM_DEPOSIT,
      label: "hyperevm",
      creditedAmount: undefined,
      title: "Confirm in your wallet",
      description: "Approve the transfer of 1,234.5 USDC on HyperEVM.",
      tone: "progress",
    },
    {
      // HyperEVM 路线在分离账户下入 Spot（`creditDestinationFor`），时长档位秒级。
      stage: "crediting" as const,
      intent: HYPEREVM_DEPOSIT,
      label: "hyperevm",
      creditedAmount: undefined,
      title: "Depositing 1,234.5 USDC…",
      description: "Crediting to Spot account · a few seconds",
      tone: "progress",
    },
  ])(
    "$stage（$label）：文案与图标按稿",
    async ({ stage, intent, creditedAmount, title, description, tone }) => {
      seedDeposit(stage, intent, creditedAmount === undefined ? {} : { creditedAmount });
      render(renderUnderTest());

      expect(toast()?.dataset["tone"]).toBe(tone);
      expect(screen.getByText(title)).toBeTruthy();
      expect(await screen.findByText(description)).toBeTruthy();
    },
  );

  it("入账目的地按账户模式：统一余额模式显示对应余额类别", async () => {
    accountMode = "unifiedAccount";
    seedDeposit("crediting");
    render(renderUnderTest());
    expect(await screen.findByText("Crediting to Unified Account · ~1 min")).toBeTruthy();
  });

  it("刷新后首次挂载即显示已持久化的进行中 Flow（Flow 由 store 恢复，toast 不依赖弹窗开过）", () => {
    seedDeposit("crediting");
    render(renderUnderTest());
    expect(screen.getByTestId("deposit-dialog-open").textContent).toBe("false");
    expect(toast()).toBeTruthy();
  });

  it("充值弹窗打开时不显示，关掉后恢复", () => {
    seedDeposit("crediting");
    render(renderUnderTest());

    act(() => fireEvent.click(screen.getByText("probe-open-deposit")));
    expect(toast()).toBeNull();

    act(() => fireEvent.click(screen.getByText("probe-close")));
    expect(toast()).toBeTruthy();
  });

  it("点击 toast ⇒ 打开充值弹窗（弹窗宿主有 Flow 即渲染当前阶段页），toast 随之隐藏", () => {
    const key = seedDeposit("slow");
    render(renderUnderTest());

    fireEvent.click(screen.getByTestId("funding-flow-toast-deposit-open"));
    expect(screen.getByTestId("deposit-dialog-open").textContent).toBe("true");
    expect(toast()).toBeNull();
    // Flow 不被结束：仍是那一笔入账中。
    expect(depositFlowStore.getState().flows[key]?.stage).toBe("crediting");
  });

  it("手动关掉 ⇒ toast 消失、Flow 不变；开合弹窗后仍保持关掉", () => {
    const key = seedDeposit("crediting");
    render(renderUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(toast()).toBeNull();
    expect(depositFlowStore.getState().flows[key]?.stage).toBe("crediting");
    expect(screen.getByTestId("deposit-dialog-open").textContent).toBe("false");

    act(() => fireEvent.click(screen.getByText("probe-open-deposit")));
    act(() => fireEvent.click(screen.getByText("probe-close")));
    expect(toast()).toBeNull();
  });

  it("关掉入账中的 toast，转为较慢不复现；到账时重新出现「received」", () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const key = seedDeposit("crediting");
    render(renderUnderTest());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    // 时间推过较慢阈值：派生阶段转 slow。
    act(() => vi.advanceTimersByTime(HOUR));
    expect(toast()).toBeNull();

    act(() =>
      depositFlowStore.getState().dispatch(key, {
        type: "credited",
        credit: { ledgerHash: "0xledger", amount: "1234.5", time: Date.now() },
      }),
    );
    expect(screen.getByText("1,234.5 USDC received")).toBeTruthy();
  });

  it("关掉后流程结束，下一条 Flow 从头显示", () => {
    const key = seedDeposit("credited");
    render(renderUnderTest());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    act(() => depositFlowStore.getState().dispatch(key, { type: "finished" }));
    act(() => {
      seedDeposit("credited", { amount: "7" }, { creditedAmount: "7" });
    });
    expect(screen.getByText("7 USDC received")).toBeTruthy();
  });

  it("只有对应的弹窗才隐藏它：提现弹窗开着时充值 toast 仍在（压在模态遮罩下）", () => {
    seedDeposit("crediting");
    render(renderUnderTest());

    act(() => fireEvent.click(screen.getByText("probe-open-withdraw")));
    expect(toast()).toBeTruthy();
  });

  it("按账户隔离：账户 A 关掉的 toast，切到账户 B 的同阶段 Flow 仍显示", () => {
    seedDeposit("crediting");
    seedDeposit("crediting", { amount: "9" }, { account: ACCOUNT_B });
    const view = render(renderUnderTest());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(toast()).toBeNull();

    view.rerender(renderUnderTest(ACCOUNT_B));
    expect(screen.getByText("Depositing 9 USDC…")).toBeTruthy();
  });
});

describe("FundingFlowToasts — Withdrawal Flow 角落 toast（ADR-0156 决策 6）", () => {
  it("没有进行中的提现 Flow ⇒ 不显示", () => {
    render(renderUnderTest());
    expect(withdrawToast()).toBeNull();
  });

  it.each([
    {
      label: "signing withdraw 1/1",
      intent: {},
      events: (): readonly WithdrawalEvent[] => [
        { type: "signingProgress", step: { phase: "withdraw", step: 1, total: 1 } },
      ],
      title: "Confirm in your wallet",
      description: "Approve the withdrawal of 7 USDC to Arbitrum.",
      tone: "progress",
    },
    {
      label: "signing transfer 1/2",
      intent: {},
      events: (): readonly WithdrawalEvent[] => [
        { type: "signingProgress", step: { phase: "transfer", step: 1, total: 2 } },
      ],
      title: "Confirm in your wallet",
      description: "Move funds from Spot to Perps to withdraw 7 USDC to Arbitrum.",
      tone: "progress",
    },
    {
      label: "confirming",
      intent: {},
      events: (now: number) => [unconfirmed(now)],
      title: "Confirming your withdrawal…",
      description: "Please don't withdraw again yet.",
      tone: "progress",
    },
    {
      label: "unverified（核实窗口过了仍无定论）",
      intent: {},
      events: (now: number) => [unconfirmed(now - HOUR, now - HOUR)],
      title: "We couldn't confirm your withdrawal",
      description: "Check your Hyperliquid history before withdrawing again.",
      tone: "warning",
    },
    {
      label: "processing",
      intent: {},
      events: (now: number) => [accepted(now)],
      title: "Withdrawing 7 USDC…",
      description: "Moving to Arbitrum · ~1 min",
      tone: "progress",
    },
    {
      label: "processing legacy-bridge",
      intent: { routeId: "legacy-bridge" as const, maxFeeUsdc: "1" },
      events: (now: number) => [accepted(now)],
      title: "Withdrawing 7 USDC…",
      description: "Moving to Arbitrum · ~5 min",
      tone: "progress",
    },
    {
      label: "slow",
      intent: {},
      events: (now: number) => [accepted(now - HOUR)],
      title: "Withdrawing 7 USDC…",
      description: "Taking longer than usual",
      tone: "progress",
    },
    {
      label: "arrived",
      intent: {},
      events: (now: number): readonly WithdrawalEvent[] => [
        accepted(now),
        { type: "arrived", arrival: arrival("6.8") },
      ],
      title: "6.8 USDC arrived on Arbitrum",
      description: "Available in your wallet",
      tone: "success",
    },
    // HyperEVM（ADR-0159）：链名按 Flow 的目标网络取，时长档位秒级。
    {
      label: "processing hyperevm",
      intent: HYPEREVM_WITHDRAWAL,
      events: (now: number) => [accepted(now)],
      title: "Withdrawing 7 USDC…",
      description: "Moving to HyperEVM · a few seconds",
      tone: "progress",
    },
    {
      label: "arrived hyperevm",
      intent: HYPEREVM_WITHDRAWAL,
      events: (now: number): readonly WithdrawalEvent[] => [
        accepted(now),
        {
          type: "ledgerConfirmed",
          ledgerHash: "0xledger",
          ledgerFee: { amount: "0.00002", asset: "HYPE" },
        },
        { type: "arrived", arrival: arrival("7") },
      ],
      title: "7 USDC arrived on HyperEVM",
      description: "Available in your wallet",
      tone: "success",
    },
    {
      label: "unverified hyperevm（到账复查翻转）",
      intent: HYPEREVM_WITHDRAWAL,
      events: (now: number): readonly WithdrawalEvent[] => [
        accepted(now),
        { type: "arrivalHeld", arrival: arrival("7") },
      ],
      title: "We couldn't confirm your withdrawal arrived",
      description: "Check your HyperEVM balance before withdrawing again.",
      tone: "warning",
    },
  ])("$label：文案与图标", ({ intent, events, title, description, tone }) => {
    seedWithdrawal(intent, events);
    render(renderUnderTest());

    expect(withdrawToast()?.dataset["tone"]).toBe(tone);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
  });

  it("提现弹窗打开时不显示，关掉后按当前阶段显示", () => {
    seedWithdrawal({}, (now) => [accepted(now)]);
    render(renderUnderTest());

    act(() => fireEvent.click(screen.getByText("probe-open-withdraw")));
    expect(withdrawToast()).toBeNull();

    act(() => fireEvent.click(screen.getByText("probe-close")));
    expect(withdrawToast()).toBeTruthy();
    expect(screen.getByText("Withdrawing 7 USDC…")).toBeTruthy();
  });

  it("点击 toast ⇒ 打开提现弹窗（宿主有 Flow 即渲染当前进度），toast 随之隐藏", () => {
    seedWithdrawal({}, (now) => [accepted(now - HOUR)]);
    render(renderUnderTest());

    fireEvent.click(screen.getByTestId("funding-flow-toast-withdraw-open"));
    expect(screen.getByTestId("withdraw-dialog-open").textContent).toBe("true");
    expect(screen.getByTestId("deposit-dialog-open").textContent).toBe("false");
    expect(withdrawToast()).toBeNull();
  });

  it("手动关掉 ⇒ 消失、弹窗不开；转较慢不复现，到账时重新出现「arrived」", () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const key = seedWithdrawal({}, (now) => [accepted(now)]);
    render(renderUnderTest());

    fireEvent.click(screen.getByTestId("funding-flow-toast-withdraw-dismiss"));
    expect(withdrawToast()).toBeNull();
    expect(screen.getByTestId("withdraw-dialog-open").textContent).toBe("false");

    // 时间推过较慢阈值：派生阶段转 slow。
    act(() => vi.advanceTimersByTime(HOUR));
    expect(withdrawToast()).toBeNull();

    act(() =>
      withdrawalFlowStore.getState().dispatch(key, { type: "arrived", arrival: arrival("6.8") }),
    );
    expect(screen.getByText("6.8 USDC arrived on Arbitrum")).toBeTruthy();
  });

  it("关掉「确认中」后核实无定论 ⇒ 「无法确认」重新出现（需要用户去核对）", () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    seedWithdrawal({}, (now) => [unconfirmed(now)]);
    render(renderUnderTest());
    fireEvent.click(screen.getByTestId("funding-flow-toast-withdraw-dismiss"));

    // 核实窗口 + 宽限过去仍无定论：派生 unverified。
    act(() => vi.advanceTimersByTime(HOUR));
    expect(screen.getByText("We couldn't confirm your withdrawal")).toBeTruthy();
  });

  it("充值与提现同时进行 ⇒ 两条都显示、各自独立开合与关掉", () => {
    seedDeposit("crediting");
    seedWithdrawal({}, (now) => [accepted(now)]);
    render(renderUnderTest());

    const stack = screen.getByRole("region", { name: "Funding progress" });
    expect(toast()).toBeTruthy();
    expect(withdrawToast()).toBeTruthy();
    // 同一容器里纵向排列（flex-col 堆叠）而非叠在同一位置。
    expect(toast()?.parentElement).toBe(stack);
    expect(withdrawToast()?.parentElement).toBe(stack);
    expect(stack.className).toContain("flex-col");

    act(() => fireEvent.click(screen.getByText("probe-open-withdraw")));
    expect(withdrawToast()).toBeNull();
    expect(toast()).toBeTruthy();
    act(() => fireEvent.click(screen.getByText("probe-close")));

    fireEvent.click(screen.getByTestId("funding-flow-toast-deposit-dismiss"));
    expect(toast()).toBeNull();
    expect(withdrawToast()).toBeTruthy();
  });

  it("按账户隔离：账户 A 关掉的提现 toast，切到账户 B 的同阶段 Flow 仍显示", () => {
    seedWithdrawal({}, (now) => [accepted(now)]);
    seedWithdrawal({}, (now) => [accepted(now, "9")], ACCOUNT_B);
    const view = render(renderUnderTest());
    fireEvent.click(screen.getByTestId("funding-flow-toast-withdraw-dismiss"));

    view.rerender(renderUnderTest(ACCOUNT_B));
    expect(screen.getByText("Withdrawing 9 USDC…")).toBeTruthy();
  });
});

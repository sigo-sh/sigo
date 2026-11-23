// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
  type SessionState,
} from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import type { LendingWriteReceipt } from "../../application/lendingWriteReceipt";
import {
  useLendingActionMutation,
  type LendingActionMutationState,
} from "../useLendingActionMutation";
import { useLendingRepayActions } from "./useLendingWriteActions";

vi.mock("../useLendingActionMutation", () => ({ useLendingActionMutation: vi.fn() }));
const accepted: LendingWriteReceipt = {
  status: "accepted",
  finality: "filled",
  tone: "success",
  code: "lending.repaid",
  params: { operation: "repay", token: "USDC" },
};
const repaySubmit = vi.fn(async () => accepted);
const repayState: LendingActionMutationState<"repay"> = {
  canSubmit: true,
  isPending: false,
  lastReceipt: undefined,
  awaitingConfirmation: false,
  refreshBlocked: false,
  submit: repaySubmit,
  retryRefresh: vi.fn(async () => true),
  reset: vi.fn(),
  release: vi.fn(),
};
vi.mocked(useLendingActionMutation).mockReturnValue(repayState as never);

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function sessionState(kind: SessionState["kind"]): SessionState {
  switch (kind) {
    case "Ready":
      return { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 };
    case "NeedsApproval":
      return { kind: "NeedsApproval", masterAddress, missing: ["builderFee"], agentAddress };
    case "WrongRole":
      return { kind: "WrongRole", address: masterAddress, role: "agent" };
    case "Resolving":
      return { kind: "Resolving", masterAddress };
    default:
      return { kind: "SignedOut" };
  }
}

const connect = vi.fn();
const explainerOpened = vi.fn();

function harness(state: SessionState) {
  const auth = {
    state,
    masterWallet: state.kind === "SignedOut" ? null : { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    connect,
  } as unknown as AccountContextValue;
  const renderExplainer = (props: EnableTradingExplainerProps): ReactNode => {
    if (props.open) explainerOpened();
    return null;
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AccountSessionProvider value={auth}>
          <TradingWriteIntentProvider renderExplainer={renderExplainer}>
            {children}
          </TradingWriteIntentProvider>
        </AccountSessionProvider>
      </QueryClientProvider>
    );
  };
}

function renderRepayActions(kind: SessionState["kind"]) {
  return renderHook(() => useLendingRepayActions({ refreshSpotBalances: async () => undefined }), {
    wrapper: harness(sessionState(kind)),
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.mocked(useLendingActionMutation).mockReturnValue(repayState as never);
});

describe("Lending Repay 写动作", () => {
  it("mutation 未就绪时恒禁用", () => {
    vi.mocked(useLendingActionMutation).mockReturnValue({
      ...repayState,
      canSubmit: false,
    } as never);
    for (const kind of ["Ready", "NeedsApproval"] as const) {
      const { result } = renderRepayActions(kind);
      expect(result.current.available).toBe(false);
      expect(
        result.current({ command: { token: 1, asset: "USDC", intent: { kind: "max" } } }).disabled,
      ).toBe(true);
      cleanup();
    }
  });

  it("mutation 就绪时，Ready 与待授权都可点击；无合法 intent 时可尝试但不提交", () => {
    for (const kind of ["Ready", "NeedsApproval"] as const) {
      const { result } = renderRepayActions(kind);
      expect(
        result.current({ command: { token: 1, asset: "USDC", intent: { kind: "max" } } }).disabled,
      ).toBe(false);
      cleanup();
    }
  });

  it("Ready 真提交；待授权打开统一说明窗且不提交", async () => {
    const command = { token: 1, asset: "USDC", intent: { kind: "max" as const } };
    const ready = renderRepayActions("Ready").result;
    expect(await act(() => ready.current({ command }).run())).toEqual({
      ran: true,
      result: accepted,
    });
    expect(repaySubmit).toHaveBeenCalledWith(command);

    cleanup();
    vi.clearAllMocks();

    const blocked = renderRepayActions("NeedsApproval").result;
    const outcome = await act(() => blocked.current({ command }).run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(repaySubmit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("上一笔结果不明 ⇒ 锁提交（awaitingConfirmation），不调 submit", async () => {
    vi.mocked(useLendingActionMutation).mockReturnValue({
      ...repayState,
      awaitingConfirmation: true,
    } as never);
    const command = { token: 1, asset: "USDC", intent: { kind: "max" as const } };
    const { result } = renderRepayActions("Ready");
    const outcome = await act(() => result.current({ command }).run());
    expect(outcome).toMatchObject({ ran: false });
    expect(repaySubmit).not.toHaveBeenCalled();
  });
});

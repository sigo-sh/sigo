// @vitest-environment jsdom
/**
 * outcome Convert 写动作（Split / Merge Outcome / Merge Question / Negate Outcome，SIGLA-1384）
 * —— Seam 1：唯一被替换的是四个 mutation hook（镜像 `useOutcomeWriteActions.test.tsx` 的撤单/
 * 平仓用例，门仍走真实 `TradingWriteIntentProvider`，**绝不 mock 门**）。
 */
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

import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import {
  useMergeOutcome,
  useMergeQuestion,
  useNegateOutcome,
  useSplitOutcome,
} from "../hooks/convert/useOutcomeConvert";
import {
  useMergeOutcomeAction,
  useMergeQuestionAction,
  useNegateOutcomeAction,
  useSplitOutcomeAction,
} from "./useOutcomeWriteActions";

vi.mock("../hooks/convert/useOutcomeConvert", () => ({
  useSplitOutcome: vi.fn(),
  useMergeOutcome: vi.fn(),
  useMergeQuestion: vi.fn(),
  useNegateOutcome: vi.fn(),
}));

const splitMutateAsync = vi.fn(async () => undefined);
const mergeMutateAsync = vi.fn(async () => undefined);
const mergeQuestionMutateAsync = vi.fn(async () => undefined);
const negateMutateAsync = vi.fn(async () => undefined);

vi.mocked(useSplitOutcome).mockReturnValue({
  mutateAsync: splitMutateAsync,
  isPending: false,
} as unknown as ReturnType<typeof useSplitOutcome>);
vi.mocked(useMergeOutcome).mockReturnValue({
  mutateAsync: mergeMutateAsync,
  isPending: false,
} as unknown as ReturnType<typeof useMergeOutcome>);
vi.mocked(useMergeQuestion).mockReturnValue({
  mutateAsync: mergeQuestionMutateAsync,
  isPending: false,
} as unknown as ReturnType<typeof useMergeQuestion>);
vi.mocked(useNegateOutcome).mockReturnValue({
  mutateAsync: negateMutateAsync,
  isPending: false,
} as unknown as ReturnType<typeof useNegateOutcome>);

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

const market = new OutcomeMarket({
  outcomeId: 3,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 1,
});

function sessionState(kind: SessionState["kind"]): SessionState {
  switch (kind) {
    case "Ready":
      return { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 };
    case "NeedsApproval":
      return { kind: "NeedsApproval", masterAddress, missing: ["builderFee"], agentAddress };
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

  return function Wrapper({ children }: { children: ReactNode }) {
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useSplitOutcomeAction", () => {
  it("amount 合法 + Ready：可点，run 真发 split", async () => {
    const { result } = renderHook(() => useSplitOutcomeAction({ market, amount: "10" }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(result.current.disabled).toBe(false);

    expect(await act(() => result.current.run())).toEqual({ ran: true, result: undefined });
    expect(splitMutateAsync).toHaveBeenCalledWith({ market, amount: "10" });
  });

  it("amount 非法（NaN / 0 / 负数）→ disabled，不发 action", async () => {
    for (const amount of ["", "abc", "0", "-1"]) {
      const { result } = renderHook(() => useSplitOutcomeAction({ market, amount }), {
        wrapper: harness(sessionState("Ready")),
      });
      expect(result.current.disabled).toBe(true);
      expect(result.current.reason).toEqual({ kind: "action", reason: "invalidAmount" });
      cleanup();
    }
    expect(splitMutateAsync).not.toHaveBeenCalled();
  });

  it("差授权：不 disabled，点击开说明窗且不发 action", async () => {
    const { result } = renderHook(() => useSplitOutcomeAction({ market, amount: "10" }), {
      wrapper: harness(sessionState("NeedsApproval")),
    });
    expect(result.current.disabled).toBe(false);
    const outcome = await act(() => result.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(splitMutateAsync).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });
});

describe("useMergeOutcomeAction", () => {
  it("amount 合法 + Ready：run 真发 merge", async () => {
    const { result } = renderHook(() => useMergeOutcomeAction({ market, amount: "5" }), {
      wrapper: harness(sessionState("Ready")),
    });
    expect(await act(() => result.current.run())).toEqual({ ran: true, result: undefined });
    expect(mergeMutateAsync).toHaveBeenCalledWith({ market, amount: "5" });
  });
});

describe("useMergeQuestionAction", () => {
  it("amount 合法 + Ready：run 真发 mergeQuestion（带 questionId）", async () => {
    const { result } = renderHook(
      () => useMergeQuestionAction({ market, questionId: 42, amount: "2" }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(await act(() => result.current.run())).toEqual({ ran: true, result: undefined });
    expect(mergeQuestionMutateAsync).toHaveBeenCalledWith({
      market,
      questionId: 42,
      amount: "2",
    });
  });
});

describe("useNegateOutcomeAction", () => {
  it("amount 合法 + Ready：run 真发 negateOutcome（带 questionId）", async () => {
    const { result } = renderHook(
      () => useNegateOutcomeAction({ market, questionId: 42, amount: "1" }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(await act(() => result.current.run())).toEqual({ ran: true, result: undefined });
    expect(negateMutateAsync).toHaveBeenCalledWith({ market, questionId: 42, amount: "1" });
  });

  it("amount 非法 → disabled", () => {
    const { result } = renderHook(
      () => useNegateOutcomeAction({ market, questionId: 42, amount: "0" }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.disabled).toBe(true);
  });
});

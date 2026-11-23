// @vitest-environment jsdom
/**
 * usePositionTpslAction —— Seam 1：打在 `TradingWriteAction` interface 上。
 *
 * 门由真实 `SessionState` 经既有 `deriveTradingIntentGate` + 真实 `TradingWriteIntentProvider`
 * 产出（**绝不 mock 门**）；裁决走真实 `assessPositionTpslDraft`；只替换写出去那一步。
 * **两壳共用这个 hook**，故本文件同时是 App 仓位 TP/SL 写路径的门控覆盖。
 *
 * 本票要证的：TP/SL 与下单**同一条门**——不再有「下单能提交、TP/SL 却静默失败」。
 */
import type { ReactNode } from "react";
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

import {
  assessPositionTpslDraft,
  type PositionTpslDraft,
  type PositionTpslLegDraft,
} from "../../application/position/PositionTpsl";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { useSubmitPositionTpsl } from "../hooks/position/useSubmitPositionTpsl";
import { usePositionTpslAction } from "./usePositionTpslAction";

vi.mock("../hooks/position/useSubmitPositionTpsl", () => ({ useSubmitPositionTpsl: vi.fn() }));

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "cross",
});

const emptyLeg: PositionTpslLegDraft = {
  enabled: false,
  orderType: "market",
  triggerPrice: "",
  limitPrice: "",
};

function draft(overrides: Partial<PositionTpslDraft> = {}): PositionTpslDraft {
  return {
    mode: "entire",
    fixedSize: "",
    tp: { enabled: true, orderType: "market", triggerPrice: "60000", limitPrice: "" },
    sl: emptyLeg,
    ...overrides,
  };
}

const assessmentFor = (d: PositionTpslDraft) =>
  assessPositionTpslDraft(d, { position, market, markPrice: "50000" });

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

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AccountSessionProvider value={auth}>
        <TradingWriteIntentProvider renderExplainer={renderExplainer}>
          {children}
        </TradingWriteIntentProvider>
      </AccountSessionProvider>
    );
  };
}

function setup(
  input: {
    readonly state?: SessionState;
    readonly draft?: PositionTpslDraft;
    readonly isPending?: boolean;
  } = {},
) {
  const submit = vi.fn(async () => ({ kind: "ok" as const, canceledExisting: false }));
  vi.mocked(useSubmitPositionTpsl).mockReturnValue({
    submit,
    isPending: input.isPending ?? false,
  });
  const currentDraft = input.draft ?? draft();
  const { result } = renderHook(
    () =>
      usePositionTpslAction({
        assessment: assessmentFor(currentDraft),
        plan: { position, market, draft: currentDraft, markPrice: "50000", existingOrders: [] },
      }),
    { wrapper: harness(input.state ?? sessionState("Ready")) },
  );
  return { action: result, submit };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("usePositionTpslAction", () => {
  it("Ready + 合法草稿：可点，run 真提交", async () => {
    const { action, submit } = setup();
    expect(action.current.disabled).toBe(false);
    expect(action.current.reason).toBeUndefined();

    expect(await act(() => action.current.run())).toEqual({
      ran: true,
      result: { kind: "ok", canceledExisting: false },
    });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("差授权：不 disabled，点击开说明窗且**不静默失败**（本票要修的正是这条）", async () => {
    const { action, submit } = setup({ state: sessionState("NeedsApproval") });
    expect(action.current.disabled).toBe(false);

    const outcome = await act(() => action.current.run());
    expect(explainerOpened).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("未连接：点击打开连接钱包入口", async () => {
    const { action, submit } = setup({ state: sessionState("SignedOut") });
    await act(() => action.current.run());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["Resolving", "WrongRole"] as const)("%s：disabled 且带门层原因", (kind) => {
    const { action } = setup({ state: sessionState(kind) });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason).toEqual({ kind: "gate", gate: kind });
  });

  it("两条腿都没开 → 动作侧 blocker 原样透传（壳不再自己重算有效性）", () => {
    const { action } = setup({ draft: draft({ tp: emptyLeg, sl: emptyLeg }) });
    expect(action.current.disabled).toBe(true);
    expect(action.current.reason).toEqual({ kind: "action", reason: "missingLeg" });
  });

  it("触发价缺失 / 非法 → 动作侧 blocker 原样透传", () => {
    const missing = setup({
      draft: draft({
        tp: { enabled: true, orderType: "market", triggerPrice: "", limitPrice: "" },
      }),
    });
    expect(missing.action.current.reason?.kind).toBe("action");
    expect(missing.action.current.disabled).toBe(true);
  });

  it("提交中：disabled，重复点击不二次提交", async () => {
    const { action, submit } = setup({ isPending: true });
    expect(action.current.disabled).toBe(true);
    expect(await act(() => action.current.run())).toEqual({ ran: false });
    expect(submit).not.toHaveBeenCalled();
  });
});

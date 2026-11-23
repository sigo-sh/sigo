// @vitest-environment jsdom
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

import type { PerpsTradingModeReceipt } from "../../application/margin/tradingModeReceipt";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { useUpdateLeverage } from "../hooks/position/useUpdateLeverage";
import { useMarginModeAction, useUpdateLeverageAction } from "./useAccountSettingActions";

vi.mock("../hooks/position/useUpdateLeverage", () => ({ useUpdateLeverage: vi.fn() }));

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
const accepted: PerpsTradingModeReceipt = {
  status: "accepted",
  finality: "filled",
  tone: "success",
  code: "tradingMode.leverageUpdated",
  params: { coin: "BTC", setting: "leverage", leverage: "12", marginMode: "isolated" },
};
const updateLeverage = vi.fn(async (_command: unknown) => accepted);

function installMutations(isPending = false, awaitingConfirmation = false): void {
  vi.mocked(useUpdateLeverage).mockReturnValue({
    submit: updateLeverage,
    isPending,
    awaitingConfirmation,
  } as unknown as ReturnType<typeof useUpdateLeverage>);
}

function sessionState(kind: SessionState["kind"]): SessionState {
  if (kind === "Ready")
    return { kind, masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 };
  if (kind === "NeedsApproval") {
    return { kind, masterAddress, missing: ["builderFee"], agentAddress };
  }
  if (kind === "WrongRole") return { kind, address: masterAddress, role: "agent" };
  if (kind === "Resolving") return { kind, masterAddress };
  return { kind: "SignedOut" };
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

installMutations();
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  installMutations();
});

describe("账户设置语义动作", () => {
  it("改杠杆区分非法、未变化与可提交，run 落内核回执", async () => {
    const { result } = renderHook(
      () => ({
        invalid: useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: null,
          currentLeverage: 10,
        }),
        unchanged: useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: 10,
          currentLeverage: 10,
        }),
        ready: useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: 12,
          currentLeverage: 10,
        }),
      }),
      { wrapper: harness(sessionState("Ready")) },
    );
    expect(result.current.invalid.reason).toEqual({ kind: "action", reason: "invalidValue" });
    expect(result.current.unchanged.reason).toEqual({ kind: "action", reason: "unchanged" });
    expect(await act(() => result.current.ready.run())).toEqual({ ran: true, result: accepted });
    expect(updateLeverage).toHaveBeenCalledWith({ kind: "leverage", leverage: 12 });
  });

  it("切保证金模式提交领域 command", async () => {
    const action = renderHook(
      () =>
        useMarginModeAction({
          address: masterAddress,
          market,
          marginMode: "cross",
          currentMarginMode: "isolated",
        }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    expect(await act(() => action.run())).toEqual({ ran: true, result: accepted });
    expect(updateLeverage).toHaveBeenCalledWith({ kind: "marginMode", marginMode: "cross" });
  });

  it("差授权时所有设置动作同门、开说明窗且不写", async () => {
    const action = renderHook(
      () =>
        useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: 12,
          currentLeverage: 10,
        }),
      { wrapper: harness(sessionState("NeedsApproval")) },
    ).result.current;
    expect(action.disabled).toBe(false);
    expect(await act(() => action.run())).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
    expect(explainerOpened).toHaveBeenCalled();
    expect(updateLeverage).not.toHaveBeenCalled();
  });

  it.each(["Resolving", "WrongRole"] as const)("%s 时禁用", (kind) => {
    const action = renderHook(
      () =>
        useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: 12,
          currentLeverage: 10,
        }),
      { wrapper: harness(sessionState(kind)) },
    ).result.current;
    expect(action.disabled).toBe(true);
    expect(action.reason).toEqual({ kind: "gate", gate: kind });
  });

  // SIGLA-498：选择等于当前权威模式即 unchanged——此前 margin mode 缺这一格，CTA 恒 active。
  it("切保证金模式选中当前权威模式时判 unchanged 且禁用", () => {
    const action = renderHook(
      () =>
        useMarginModeAction({
          address: masterAddress,
          market,
          marginMode: "cross",
          currentMarginMode: "cross",
        }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    expect(action.disabled).toBe(true);
    expect(action.reason).toEqual({ kind: "action", reason: "unchanged" });
  });

  // SIGLA-498：上一次写没拿到确定 ack ⇒ 收敛前不提供可提交 CTA，压过「值变没变」。
  it.each([
    [
      "改杠杆",
      () =>
        useUpdateLeverageAction({
          address: masterAddress,
          market,
          leverage: 12,
          currentLeverage: 10,
        }),
    ],
    [
      "切保证金模式",
      () =>
        useMarginModeAction({
          address: masterAddress,
          market,
          marginMode: "cross",
          currentMarginMode: "isolated",
        }),
    ],
  ])("%s 在未确认的写收敛前禁用且不再提交", async (_label, useAction) => {
    installMutations(false, true);
    const action = renderHook(useAction, { wrapper: harness(sessionState("Ready")) }).result
      .current;

    expect(action.disabled).toBe(true);
    expect(action.reason).toEqual({ kind: "action", reason: "awaitingConfirmation" });
    expect(await act(() => action.run())).toEqual({
      ran: false,
      reason: { kind: "action", reason: "awaitingConfirmation" },
    });
    expect(updateLeverage).not.toHaveBeenCalled();
  });

  it("mutation pending 时禁止重复提交", async () => {
    installMutations(true);
    const action = renderHook(
      () =>
        useMarginModeAction({
          address: masterAddress,
          market,
          marginMode: "cross",
          currentMarginMode: "isolated",
        }),
      { wrapper: harness(sessionState("Ready")) },
    ).result.current;
    expect(action.isPending).toBe(true);
    expect(await act(() => action.run())).toEqual({ ran: false });
    expect(updateLeverage).not.toHaveBeenCalled();
  });
});

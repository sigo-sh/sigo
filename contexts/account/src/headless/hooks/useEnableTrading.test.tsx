// @vitest-environment jsdom
/**
 * `useEnableTrading()` 单元测试（CONTEXT「Enable Trading」+ ADR-0055）。
 *
 * 连签时序/供给/失败即停已归 AuthSession（contexts/account AuthSession.test 整机覆盖）；
 * 本 hook 退化为快照选择 + 能力派生——通过 `AccountContext` 暴露可控 state/enable，
 * 断言：steps=NeedsApproval.missing、run 委托 session、needsDeposit / isExternalWallet 派生。
 */
import type { ReactNode } from "react";
import { renderHook as testingRenderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { EnableTradingState } from "../../application/AuthSession";
import type { ApprovalStep, SessionState } from "../../domain/onboarding";
import type { WalletCustody } from "../../domain/walletCapabilities";
import { AccountContext, type AccountContextValue } from "../providers/accountContext";
import { useEnableTrading } from "./useEnableTrading";

interface AuthStub {
  state: SessionState;
  masterWallet: { custody: WalletCustody } | null;
  enable: EnableTradingState;
  enableTrading: () => Promise<boolean>;
}

const enableTradingRun = vi.fn(async () => true);

const auth: AuthStub = {
  state: { kind: "SignedOut" },
  masterWallet: null,
  enable: { pending: false, step: null, phase: null, error: null },
  enableTrading: enableTradingRun,
};

function wrapper({ children }: { children: ReactNode }) {
  return <AccountContext value={auth as AccountContextValue}>{children}</AccountContext>;
}

const renderHook = (callback: () => ReturnType<typeof useEnableTrading>) =>
  testingRenderHook(callback, { wrapper });

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function needsApproval(missing: ReadonlyArray<ApprovalStep>): SessionState {
  return { kind: "NeedsApproval", masterAddress, missing, agentAddress };
}

function resetAuth(overrides: Partial<AuthStub> = {}): void {
  auth.state = overrides.state ?? { kind: "SignedOut" };
  auth.masterWallet = overrides.masterWallet ?? null;
  auth.enable = overrides.enable ?? { pending: false, step: null, phase: null, error: null };
  auth.enableTrading = overrides.enableTrading ?? enableTradingRun;
}

describe("useEnableTrading", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("steps = NeedsApproval.missing（数据即连签序列）；run 即 session.enableTrading", async () => {
    resetAuth({ state: needsApproval(["agent", "builderFee"]) });
    const { result } = renderHook(() => useEnableTrading());

    expect(result.current.steps).toEqual(["agent", "builderFee"]);
    await result.current.run();
    expect(enableTradingRun).toHaveBeenCalledTimes(1);
  });

  it("只缺 fee → steps 单元素（NeedsBuilderFee 等价档，禁写死两步）", () => {
    resetAuth({ state: needsApproval(["builderFee"]) });
    expect(renderHook(() => useEnableTrading()).result.current.steps).toEqual(["builderFee"]);
  });

  it("非 NeedsApproval（Ready/SignedOut）→ steps 空", () => {
    resetAuth({
      state: { kind: "Ready", masterAddress, agentAddress, builderFeeApprovedTenthsOfBp: 5 },
    });
    expect(renderHook(() => useEnableTrading()).result.current.steps).toEqual([]);
  });

  it("step / isPending 直读 session 快照命令生命周期（null → idle）", () => {
    resetAuth({
      state: needsApproval(["agent", "builderFee"]),
      enable: { pending: true, step: "agent", phase: "awaitingSignature", error: null },
    });
    const { result } = renderHook(() => useEnableTrading());
    expect(result.current.step).toBe("agent");
    expect(result.current.isPending).toBe(true);

    resetAuth({ state: needsApproval(["builderFee"]) });
    expect(renderHook(() => useEnableTrading()).result.current.step).toBe("idle");
  });

  it("needsDeposit：enable.error 为 must deposit 文案时 true", () => {
    resetAuth({
      state: needsApproval(["agent", "builderFee"]),
      enable: {
        pending: false,
        step: null,
        phase: null,
        error: new Error("Must deposit before performing actions"),
      },
    });
    expect(renderHook(() => useEnableTrading()).result.current.needsDeposit).toBe(true);
  });

  it("signsSilently：只由钱包 capability 决定", () => {
    resetAuth({
      state: needsApproval(["agent", "builderFee"]),
      masterWallet: { custody: "phone" },
    });
    expect(renderHook(() => useEnableTrading()).result.current.signsSilently).toBe(false);

    resetAuth({
      state: needsApproval(["agent", "builderFee"]),
      masterWallet: { custody: "local" },
    });
    expect(renderHook(() => useEnableTrading()).result.current.signsSilently).toBe(true);

    resetAuth({ state: needsApproval(["agent", "builderFee"]), masterWallet: null });
    expect(renderHook(() => useEnableTrading()).result.current.signsSilently).toBe(false);
  });
});

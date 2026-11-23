// @vitest-environment jsdom
/**
 * useUnresolvedWriteAttempt —— 未决写尝试的 headless 读写口（ADR-0204 决策 3）。
 * 锁挂在会话上：写确认面卸载重开，同一目标仍锁着，直至回读出结论或用户确认已核实。
 */
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { AccountContext, type AccountContextValue } from "../providers/accountContext";
import { useUnresolvedWriteAttempt } from "./useUnresolvedWriteAttempt";

const master = asAddress("0x1111111111111111111111111111111111111111");
const agent = asAddress("0x2222222222222222222222222222222222222222");

function wrapperFor() {
  const state = {
    kind: "Ready",
    masterAddress: master,
    agentAddress: agent,
    builderFeeApprovedTenthsOfBp: 10,
  } as const;
  const session = {
    getSnapshot: () => ({ state }) as never,
    subscribe: () => () => undefined,
  };
  const value = { session } as unknown as AccountContextValue;
  return function Wrapper({ children }: { children: ReactNode }) {
    return <AccountContext value={value}>{children}</AccountContext>;
  };
}

describe("useUnresolvedWriteAttempt", () => {
  it("登记后关窗重开（卸载再挂载），同一目标仍锁；异目标不锁", () => {
    const wrapper = wrapperFor();
    const first = renderHook(() => useUnresolvedWriteAttempt("BTC:buy"), { wrapper });
    act(() => first.result.current.register());
    first.unmount();

    const reopened = renderHook(() => useUnresolvedWriteAttempt("BTC:buy"), { wrapper });
    const other = renderHook(() => useUnresolvedWriteAttempt("BTC:sell"), { wrapper });
    expect(reopened.result.current.isUnresolved).toBe(true);
    expect(other.result.current.isUnresolved).toBe(false);
  });

  it("用户确认「我已核实」后，所有读该目标的消费者同步解锁", () => {
    const wrapper = wrapperFor();
    const surface = renderHook(() => useUnresolvedWriteAttempt("BTC:buy"), { wrapper });
    const verdict = renderHook(() => useUnresolvedWriteAttempt("BTC:buy"), { wrapper });
    act(() => surface.result.current.register());
    expect(verdict.result.current.isUnresolved).toBe(true);

    act(() => surface.result.current.resolve());
    expect(verdict.result.current.isUnresolved).toBe(false);
  });

  it("目标为 null（尚无可写目标）时恒不锁", () => {
    const { result } = renderHook(() => useUnresolvedWriteAttempt(null), {
      wrapper: wrapperFor(),
    });
    expect(result.current.isUnresolved).toBe(false);
  });
});

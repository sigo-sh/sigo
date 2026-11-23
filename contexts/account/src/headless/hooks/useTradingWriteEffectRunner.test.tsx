// @vitest-environment jsdom
/**
 * useTradingWriteEffectRunner —— 交易写回执里授权类 effect 的唯一执行器（ADR-0187 决策 4）。
 * 两壳共用：壳拿到回执只调它，不再各自识别 builder / agent 拒单。
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { useTradingWriteEffectRunner } from "./useTradingWriteEffectRunner";

const auth = vi.hoisted(() => ({
  refresh: vi.fn(async () => undefined),
  invalidateAgent: vi.fn(async (_address: string) => undefined),
}));

vi.mock("../providers/accountContext", () => ({
  useAccountContext: () => auth,
}));

const agent = asAddress("0x2222222222222222222222222222222222222222");

beforeEach(() => {
  auth.refresh.mockClear();
  auth.invalidateAgent.mockClear();
});

describe("useTradingWriteEffectRunner", () => {
  it("refreshAuthorization → 刷新授权会话（builder fee 被页外撤销，SIGLA-1395）", () => {
    const { result } = renderHook(() => useTradingWriteEffectRunner());
    result.current({ effect: { kind: "refreshAuthorization" } });
    expect(auth.refresh).toHaveBeenCalledOnce();
    expect(auth.invalidateAgent).not.toHaveBeenCalled();
  });

  it("invalidateAgent → 作废本次签名的 agent（ADR-0177：mobile 落到金库静默档重新装配）", () => {
    const { result } = renderHook(() => useTradingWriteEffectRunner());
    result.current({ effect: { kind: "invalidateAgent", agentAddress: agent } });
    expect(auth.invalidateAgent).toHaveBeenCalledWith(agent);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it("无 effect 的回执什么都不动", () => {
    const { result } = renderHook(() => useTradingWriteEffectRunner());
    result.current({});
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.invalidateAgent).not.toHaveBeenCalled();
  });
});

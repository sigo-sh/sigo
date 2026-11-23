// @vitest-environment jsdom
/**
 * useMasterAddress 单元测试 —— 读账户身份（Read Account Identity）。
 *
 * 守的不变量：只读身份 = 已连接 master wallet 地址，**连上即有、不依赖 agent / signer**。
 * 这是「读身份与写能力解耦」（ADR-0013）在 account 发布面上的最小契约。
 */
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { SessionState } from "../../domain/onboarding";
import { useMasterAddress } from "./useMasterAddress";

const auth = {
  masterWallet: null as { address: string } | null,
  agentWallet: null as { address: string } | null,
  state: { kind: "SignedOut" } as SessionState,
};

vi.mock("../providers/accountContext", () => ({
  useAccountContext: () => auth,
}));

const master = "0x1111111111111111111111111111111111111111";

describe("useMasterAddress（读账户身份）", () => {
  it("连了 master、未授权 agent（signer 缺位）时，仍返回 master 地址", () => {
    auth.masterWallet = { address: master };
    auth.agentWallet = null; // 写能力未就绪
    const { result } = renderHook(() => useMasterAddress());
    expect(result.current).toBe(asAddress(master));
  });

  it("未连 master 时返回 undefined（只读查询应 disabled，不发匿名请求）", () => {
    auth.masterWallet = null;
    auth.agentWallet = null;
    auth.state = { kind: "SignedOut" };
    const { result } = renderHook(() => useMasterAddress());
    expect(result.current).toBeUndefined();
  });

  it("关联桌面账户（本机无 master 签名器）：取会话状态里的账户地址（SIGLA-1487）", () => {
    auth.masterWallet = null;
    auth.state = { kind: "Resolving", masterAddress: asAddress(master) };
    const { result } = renderHook(() => useMasterAddress());
    expect(result.current).toBe(asAddress(master));
  });
});

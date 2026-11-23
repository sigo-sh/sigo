import { describe, expect, it, vi } from "vitest";

import { endComputerLogin, pairedLogoutComplete } from "./pairedLogout";

// Web 先退出（SIGLA-1710，ADR-0207 §6）：本机清理、server 会话结束、交易授权撤销三项分别如实回报，任一项没做成都不算完成。

function logoutDeps(overrides: Partial<Parameters<typeof endComputerLogin>[0]> = {}) {
  return {
    agentOnChain: vi.fn(() => Promise.resolve(true)),
    requestRevocation: vi.fn(() => Promise.resolve()),
    endSession: vi.fn(() => Promise.resolve()),
    isUnauthorized: () => false,
    clearSession: vi.fn(() => Promise.resolve()),
    clearAgentKey: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

describe("endComputerLogin", () => {
  it("设备 agent 在链上：撤销请求送到手机后只算「交易授权待撤销」，不算设备已移除", async () => {
    const deps = logoutDeps();
    const result = await endComputerLogin(deps);
    expect(result).toEqual({ localCleared: true, sessionEnded: true, tradingKey: "pending" });
    expect(pairedLogoutComplete(result)).toBe(false);
    expect(deps.requestRevocation).toHaveBeenCalledTimes(1);
  });

  it("设备 agent 从没上链：不发撤销；server 会话结束、本机清干净 = 设备已移除", async () => {
    const deps = logoutDeps({ agentOnChain: vi.fn(() => Promise.resolve(false)) });
    const result = await endComputerLogin(deps);
    expect(result).toEqual({ localCleared: true, sessionEnded: true, tradingKey: "none" });
    expect(pairedLogoutComplete(result)).toBe(true);
    expect(deps.requestRevocation).not.toHaveBeenCalled();
  });

  it("手机与 server 都够不着：分别记为没送达 / 没结束，本机照样清", async () => {
    const deps = logoutDeps({
      requestRevocation: vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
      endSession: vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    });
    expect(await endComputerLogin(deps)).toEqual({
      localCleared: true,
      sessionEnded: false,
      tradingKey: "unrequested",
    });
    expect(deps.clearSession).toHaveBeenCalledTimes(1);
    expect(deps.clearAgentKey).toHaveBeenCalledTimes(1);
  });

  it("server 回 401：会话本来就无效，算已结束", async () => {
    const unauthorized = new Error("401");
    const deps = logoutDeps({
      endSession: vi.fn(() => Promise.reject(unauthorized)),
      isUnauthorized: (error) => error === unauthorized,
    });
    expect((await endComputerLogin(deps)).sessionEnded).toBe(true);
  });

  it("agent key 清不掉：如实回报，并保留本机会话记录——用户再退一次会把三步重走一遍，不会被报成已退出", async () => {
    const deps = logoutDeps({
      agentOnChain: vi.fn(() => Promise.resolve(false)),
      clearAgentKey: vi.fn(() => Promise.reject(new Error("IndexedDB blocked"))),
    });
    const result = await endComputerLogin(deps);
    expect(result).toEqual({ localCleared: false, sessionEnded: true, tradingKey: "none" });
    expect(pairedLogoutComplete(result)).toBe(false);
    expect(deps.clearSession).not.toHaveBeenCalled();
  });

  it("会话记录清不掉：同样如实回报", async () => {
    const deps = logoutDeps({
      agentOnChain: vi.fn(() => Promise.resolve(false)),
      clearSession: vi.fn(() => Promise.reject(new Error("IndexedDB blocked"))),
    });
    expect((await endComputerLogin(deps)).localCleared).toBe(false);
    expect(deps.clearAgentKey).toHaveBeenCalledTimes(1);
  });
});

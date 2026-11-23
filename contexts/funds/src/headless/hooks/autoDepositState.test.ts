import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  deriveAutoDepositPhase,
  nextAutoDepositArmedAccount,
  shouldFireAutoDeposit,
  type AutoDepositStateInput,
} from "./autoDepositState";

const MIN = "5";
const ENOUGH_USDC = new BigNumber("10");
const BELOW_MIN_USDC = new BigNumber("3");
const ENOUGH_ETH = new BigNumber("0.01");
const NO_GAS_ETH = new BigNumber("0");

function input(over: Partial<AutoDepositStateInput>): AutoDepositStateInput {
  return {
    usdcBalance: ENOUGH_USDC,
    ethBalance: ENOUGH_ETH,
    minUsdc: MIN,
    bridgeStatus: "idle",
    ...over,
  };
}

describe("deriveAutoDepositPhase", () => {
  it("余额未就绪 → loading", () => {
    expect(deriveAutoDepositPhase(input({ usdcBalance: undefined }))).toBe("loading");
    expect(deriveAutoDepositPhase(input({ ethBalance: undefined }))).toBe("loading");
  });

  it("USDC 不足 → need-funds", () => {
    expect(deriveAutoDepositPhase(input({ usdcBalance: BELOW_MIN_USDC }))).toBe("need-funds");
  });

  it("USDC 够但没 gas → need-gas", () => {
    expect(deriveAutoDepositPhase(input({ ethBalance: NO_GAS_ETH }))).toBe("need-gas");
  });

  it("余额齐备且 idle → bridging（即将自动签）", () => {
    expect(deriveAutoDepositPhase(input({}))).toBe("bridging");
  });

  it("mutation pending → bridging", () => {
    expect(deriveAutoDepositPhase(input({ bridgeStatus: "pending" }))).toBe("bridging");
  });

  it("mutation success → submitted", () => {
    expect(deriveAutoDepositPhase(input({ bridgeStatus: "success" }))).toBe("submitted");
  });

  it("mutation error → error", () => {
    expect(deriveAutoDepositPhase(input({ bridgeStatus: "error" }))).toBe("error");
  });

  it("mutation 状态优先于余额：桥发出后 USDC 回落到 0 仍不误判 need-funds", () => {
    // 桥成功后钱包 USDC 已转走（余额=0），但 status=success 应保持 submitted
    expect(
      deriveAutoDepositPhase(input({ usdcBalance: new BigNumber("0"), bridgeStatus: "success" })),
    ).toBe("submitted");
    // pending 期间余额回落也保持 bridging（不回 need-funds）
    expect(
      deriveAutoDepositPhase(input({ usdcBalance: new BigNumber("0"), bridgeStatus: "pending" })),
    ).toBe("bridging");
  });
});

describe("shouldFireAutoDeposit", () => {
  it("idle + 余额齐备 → true", () => {
    expect(shouldFireAutoDeposit(input({}))).toBe(true);
  });

  it("余额未就绪 → false", () => {
    expect(shouldFireAutoDeposit(input({ usdcBalance: undefined }))).toBe(false);
    expect(shouldFireAutoDeposit(input({ ethBalance: undefined }))).toBe(false);
  });

  it("USDC 不足 / 没 gas → false", () => {
    expect(shouldFireAutoDeposit(input({ usdcBalance: BELOW_MIN_USDC }))).toBe(false);
    expect(shouldFireAutoDeposit(input({ ethBalance: NO_GAS_ETH }))).toBe(false);
  });

  it("幂等：mutation 一旦离开 idle 即恒 false（pending/success/error 都不再发）", () => {
    expect(shouldFireAutoDeposit(input({ bridgeStatus: "pending" }))).toBe(false);
    expect(shouldFireAutoDeposit(input({ bridgeStatus: "success" }))).toBe(false);
    expect(shouldFireAutoDeposit(input({ bridgeStatus: "error" }))).toBe(false);
  });
});

describe("nextAutoDepositArmedAccount — 自动桥轮询生命周期（ADR-0155 决策 5）", () => {
  const A = "0xAaAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const a = A.toLowerCase();

  it("从未打开过入口 ⇒ 不武装", () => {
    expect(nextAutoDepositArmedAccount(null, { open: false, account: A })).toBeNull();
  });

  it("入口打开 ⇒ 为当前账户武装", () => {
    expect(nextAutoDepositArmedAccount(null, { open: true, account: A })).toBe(a);
  });

  it("关掉入口后保持武装", () => {
    expect(nextAutoDepositArmedAccount(a, { open: false, account: A })).toBe(a);
  });

  it("登出 ⇒ 解除；重新登录同一账户也不自动恢复", () => {
    const loggedOut = nextAutoDepositArmedAccount(a, { open: false, account: null });
    expect(loggedOut).toBeNull();
    expect(nextAutoDepositArmedAccount(loggedOut, { open: false, account: A })).toBeNull();
  });

  it("切到别的账户 ⇒ 解除；新账户要打开入口才武装", () => {
    expect(nextAutoDepositArmedAccount(a, { open: false, account: B })).toBeNull();
    expect(nextAutoDepositArmedAccount(a, { open: true, account: B })).toBe(B);
  });

  it("入口开着但账户未就绪 ⇒ 不武装", () => {
    expect(nextAutoDepositArmedAccount(null, { open: true, account: null })).toBeNull();
  });
});

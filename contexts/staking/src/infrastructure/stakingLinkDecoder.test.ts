import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { decodeStakingLink } from "./stakingLinkDecoder";

// mainnet 实测样本(SIGLA-1011 `run-4-mainnet-scan.log`)的一对互指账户,地址已脱敏补齐。
const TRADING = "0xF5D800000000000000000000000000000000AD53" as Address;
const STAKING = "0x423d000000000000000000000000000000002e06" as Address;

describe("decodeStakingLink", () => {
  it("null / 缺字段 → unlinked", () => {
    expect(decodeStakingLink(null, TRADING)).toEqual({ kind: "unlinked" });
    expect(decodeStakingLink(undefined, TRADING)).toEqual({ kind: "unlinked" });
  });

  it("requested → 待确认", () => {
    expect(decodeStakingLink({ type: "requested", stakingUser: STAKING }, TRADING)).toEqual({
      kind: "requested",
    });
  });

  it("以 trading 方查询:{type: tradingUser, stakingUser} → 我是 trading 方", () => {
    expect(decodeStakingLink({ type: "tradingUser", stakingUser: STAKING }, TRADING)).toEqual({
      kind: "linked",
      role: "trading",
      tradingUser: TRADING.toLowerCase(),
      stakingUser: STAKING,
    });
  });

  it("以 staking 方查询:{type: stakingUser, tradingUser}(SDK 类型声明错的那一侧)→ 我是 staking 方", () => {
    expect(decodeStakingLink({ type: "stakingUser", tradingUser: TRADING }, STAKING)).toEqual({
      kind: "linked",
      role: "staking",
      tradingUser: TRADING.toLowerCase(),
      stakingUser: STAKING,
    });
  });

  it.each([
    ["未知 type", { type: "disabled", tradingUser: TRADING }],
    ["staking 视角却按 SDK 类型带 stakingUser", { type: "stakingUser", stakingUser: STAKING }],
    ["地址非法", { type: "tradingUser", stakingUser: "0x123" }],
    ["非对象", "linked"],
  ])("认不出的形状(%s)抛错,不当成未链接", (_label, raw) => {
    expect(() => decodeStakingLink(raw, TRADING)).toThrow(/unrecognized stakingLink/);
  });
});

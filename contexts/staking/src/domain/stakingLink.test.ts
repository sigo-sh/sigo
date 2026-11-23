import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  oppositeStakingLinkRole,
  stakingLinkAction,
  stakingLinkStateAfter,
  stakingLinkStep,
  validateStakingLinkPeer,
} from "./stakingLink";

const SELF = "0x8d18fc5aa60a36dc09ed46c2456e9236c670b261" as Address;
const PEER_CHECKSUM = "0x91697f31f6d6eFefF708eE44ff90673F9Ad93788";

describe("validateStakingLinkPeer", () => {
  it("空串 / 纯空白 → required", () => {
    expect(validateStakingLinkPeer("", SELF)).toBe("required");
    expect(validateStakingLinkPeer("   ", SELF)).toBe("required");
  });

  it.each([
    ["非 hex", "0xzz97f31f6d6eFefF708eE44ff90673F9Ad93788"],
    ["长度不足", "0x91697f31"],
    ["缺 0x", "91697f31f6d6eFefF708eE44ff90673F9Ad93788"],
  ])("%s → invalidAddress", (_label, input) => {
    expect(validateStakingLinkPeer(input, SELF)).toBe("invalidAddress");
  });

  it("合法 checksum / 全小写 / 首尾空白均放行", () => {
    expect(validateStakingLinkPeer(PEER_CHECKSUM, SELF)).toBeUndefined();
    expect(validateStakingLinkPeer(PEER_CHECKSUM.toLowerCase(), SELF)).toBeUndefined();
    expect(validateStakingLinkPeer(`  ${PEER_CHECKSUM}  `, SELF)).toBeUndefined();
  });

  it("自身地址(大小写无关)→ selfAddress", () => {
    expect(validateStakingLinkPeer(SELF, SELF)).toBe("selfAddress");
    expect(validateStakingLinkPeer("0x8d18FC5Aa60a36Dc09ED46c2456e9236c670b261", SELF)).toBe(
      "selfAddress",
    );
  });

  it("未知自身地址时不判 self", () => {
    expect(validateStakingLinkPeer(SELF, undefined)).toBeUndefined();
  });
});

describe("stakingLinkAction", () => {
  it("trading 方发起:user = staking 地址(小写),isFinalize false", () => {
    expect(stakingLinkAction({ role: "trading", peer: PEER_CHECKSUM as Address })).toEqual({
      user: PEER_CHECKSUM.toLowerCase(),
      isFinalize: false,
    });
  });

  it("staking 方确认:user = trading 地址,isFinalize true", () => {
    expect(stakingLinkAction({ role: "staking", peer: SELF })).toEqual({
      user: SELF,
      isFinalize: true,
    });
  });
});

describe("角色与步骤", () => {
  it("对调角色", () => {
    expect(oppositeStakingLinkRole("trading")).toBe("staking");
    expect(oppositeStakingLinkRole("staking")).toBe("trading");
  });

  it("trading 签完 = requested;staking 签完 = linked", () => {
    expect(stakingLinkStep("trading")).toBe("requested");
    expect(stakingLinkStep("staking")).toBe("linked");
  });
});

describe("stakingLinkStateAfter", () => {
  it("trading 方发起受理后 → requested", () => {
    expect(
      stakingLinkStateAfter({ role: "trading", peer: PEER_CHECKSUM as Address }, SELF),
    ).toEqual({
      kind: "requested",
    });
  });

  it("staking 方确认受理后 → 已链接、我是 staking 方，两侧地址小写", () => {
    expect(
      stakingLinkStateAfter({ role: "staking", peer: SELF }, PEER_CHECKSUM as Address),
    ).toEqual({
      kind: "linked",
      role: "staking",
      tradingUser: SELF,
      stakingUser: PEER_CHECKSUM.toLowerCase(),
    });
  });
});

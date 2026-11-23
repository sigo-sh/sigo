/**
 * onboarding 领域纯函数测试（自 hyperliquid-auth onboarding.test.ts 平移重塑，ADR-0055）。
 * deriveChainReadiness：missing 精确到步；isBuilderApproved 两壳共享判定。
 */
import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { deriveChainReadiness, isBuilderApproved, type ChainReadinessInputs } from "./onboarding";

const AGENT = asAddress("0x" + "b".repeat(40));
const BUILDER = asAddress("0x" + "c".repeat(40));
/** 下单 wire `f`（tenths of bp）。 */
const FEE = 50;
const NOW = 1_000_000;
const DAY_MS = 86_400_000;
const ALIVE = { address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS };

function inputs(overrides: Partial<ChainReadinessInputs> = {}): ChainReadinessInputs {
  return {
    role: "user",
    multiSigSigners: null,
    approvedBuilders: [],
    maxBuilderFeeTenthsOfBp: 0,
    requiredBuilderFeeTenthsOfBp: FEE,
    agents: [],
    localAgentAddress: null,
    builderAddress: BUILDER,
    now: NOW,
    ...overrides,
  };
}

describe("deriveChainReadiness", () => {
  it.each(["agent", "vault", "subAccount"] as const)("role=%s → WrongRole", (role) => {
    expect(deriveChainReadiness(inputs({ role }))).toEqual({ kind: "WrongRole", role });
  });

  it("multiSigSigners 非 null → WrongRole(multiSig)；null → 走原裁决", () => {
    expect(
      deriveChainReadiness(inputs({ multiSigSigners: { authorizedUsers: [], threshold: 1 } })),
    ).toEqual({
      kind: "WrongRole",
      role: "multiSig",
    });
    expect(deriveChainReadiness(inputs({ multiSigSigners: null })).kind).toBe("NeedsApproval");
  });

  it.each(["agent", "vault", "subAccount"] as const)(
    "userRole=%s 优先于多签：role 保持原值",
    (role) => {
      expect(deriveChainReadiness(inputs({ role, multiSigSigners: {} }))).toEqual({
        kind: "WrongRole",
        role,
      });
    },
  );

  it("全缺 → missing=[agent, builderFee]（顺序即连签执行序）", () => {
    expect(deriveChainReadiness(inputs())).toEqual({
      kind: "NeedsApproval",
      missing: ["agent", "builderFee"],
      agentAddress: null,
      builderFeeApprovedTenthsOfBp: 0,
    });
  });

  it("agent alive 但 builder 未批 → 只缺 builderFee", () => {
    expect(deriveChainReadiness(inputs({ agents: [ALIVE], localAgentAddress: AGENT }))).toEqual({
      kind: "NeedsApproval",
      missing: ["builderFee"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 0,
    });
  });

  it("agent 过期但 fee 已批 → 只缺 agent（不连带重签 fee）", () => {
    const expired = { ...ALIVE, validUntil: NOW - 1 };
    expect(
      deriveChainReadiness(
        inputs({
          agents: [expired],
          localAgentAddress: AGENT,
          approvedBuilders: [BUILDER],
          maxBuilderFeeTenthsOfBp: FEE,
        }),
      ),
    ).toEqual({
      kind: "NeedsApproval",
      missing: ["agent"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: FEE,
    });
  });

  it("agent 到期前 8 天仍 Ready；前 6 天进入 GRACE 且只补 agent", () => {
    const approved = {
      localAgentAddress: AGENT,
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: FEE,
    } as const;

    expect(
      deriveChainReadiness(
        inputs({
          ...approved,
          agents: [{ ...ALIVE, validUntil: NOW + 8 * DAY_MS }],
        }),
      ).kind,
    ).toBe("Ready");
    expect(
      deriveChainReadiness(
        inputs({
          ...approved,
          agents: [{ ...ALIVE, validUntil: NOW + 6 * DAY_MS }],
        }),
      ),
    ).toEqual({
      kind: "NeedsApproval",
      missing: ["agent"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: FEE,
    });
  });

  it("别人的 alive agent 与我们无关：本地 agent 不在链上列表 → 仍缺 agent（ADR-0013）", () => {
    const other = asAddress("0x" + "d".repeat(40));
    expect(
      deriveChainReadiness(
        inputs({ agents: [{ ...ALIVE, address: other }], localAgentAddress: AGENT }),
      ).kind,
    ).toBe("NeedsApproval");
  });

  it("agent alive + builder 已批 → Ready（地址大小写归一化匹配）", () => {
    expect(
      deriveChainReadiness(
        inputs({
          agents: [ALIVE],
          localAgentAddress: asAddress(AGENT.toLowerCase()),
          approvedBuilders: [asAddress(BUILDER.toLowerCase())],
          maxBuilderFeeTenthsOfBp: FEE,
        }),
      ),
    ).toEqual({
      kind: "Ready",
      agentAddress: asAddress(AGENT.toLowerCase()),
      builderFeeApprovedTenthsOfBp: FEE,
    });
  });
});

describe("isBuilderApproved（两壳共享判定）", () => {
  const base = { approvedBuilders: [BUILDER], requiredFeeTenthsOfBp: FEE, builder: BUILDER };

  it.each([
    { name: "max=0", max: 0, listed: true, expected: false },
    { name: "max=10 < f=50", max: 10, listed: true, expected: false },
    { name: "max=50 = f", max: 50, listed: true, expected: true },
    { name: "max=100 > f", max: 100, listed: true, expected: true },
    { name: "不在 approvedBuilders", max: 50, listed: false, expected: false },
  ])("$name → $expected", ({ max, listed, expected }) => {
    expect(
      isBuilderApproved({
        ...base,
        approvedBuilders: listed ? [BUILDER] : [],
        maxBuilderFeeTenthsOfBp: max,
      }),
    ).toBe(expected);
  });

  it("大小写不敏感", () => {
    expect(
      isBuilderApproved({
        ...base,
        approvedBuilders: [BUILDER.toUpperCase().replace("0X", "0x")],
        maxBuilderFeeTenthsOfBp: FEE,
        builder: BUILDER.toLowerCase(),
      }),
    ).toBe(true);
  });
});

describe("deriveChainReadiness · 授权额不足", () => {
  it("0 < max < f 且 agent alive → NeedsApproval{builderFee}，带回当前授权额", () => {
    expect(
      deriveChainReadiness(
        inputs({
          agents: [ALIVE],
          localAgentAddress: AGENT,
          approvedBuilders: [BUILDER],
          maxBuilderFeeTenthsOfBp: 10,
        }),
      ),
    ).toEqual({
      kind: "NeedsApproval",
      missing: ["builderFee"],
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 10,
    });
  });
});

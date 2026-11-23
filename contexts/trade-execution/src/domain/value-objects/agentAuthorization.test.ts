import { describe, expect, it } from "vitest";

import {
  AGENT_AUTHORIZATION_MAX_TTL_MS,
  agentListedLive,
  checkAgentAuthorization,
  DELEGATION_MAX_VALIDITY_MS,
  hlBotAgentName,
  REVOKE_MAX_VALIDITY_MS,
  type BotAgentAuthorization,
} from "./agentAuthorization";

const ISSUED = 1_800_000_000_000;

function request(overrides: Partial<BotAgentAuthorization> = {}): BotAgentAuthorization {
  const validUntil = overrides.validUntil ?? ISSUED + DELEGATION_MAX_VALIDITY_MS;
  return {
    venue: "hl",
    network: "testnet",
    master: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    agentAddress: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
    kind: "activate",
    agentName: hlBotAgentName(validUntil),
    validUntil,
    issuedAt: ISSUED,
    expiresAt: ISSUED + AGENT_AUTHORIZATION_MAX_TTL_MS,
    requestId: "r1",
    ...overrides,
  };
}

describe("checkAgentAuthorization（ADR-0188 §2.4 步骤 1）", () => {
  it("恰在上限内通过", () => {
    expect(checkAgentAuthorization(request())).toBeNull();
  });

  it("expiresAt − issuedAt ≤ 10 min 且 > 0", () => {
    expect(
      checkAgentAuthorization(request({ expiresAt: ISSUED + AGENT_AUTHORIZATION_MAX_TTL_MS + 1 })),
    ).toBe("ttl_out_of_range");
    expect(checkAgentAuthorization(request({ expiresAt: ISSUED }))).toBe("ttl_out_of_range");
  });

  it("activate / rotate 的 validUntil ≤ issuedAt + 90 d；revoke ≤ issuedAt + 10 min", () => {
    const tooLong = ISSUED + DELEGATION_MAX_VALIDITY_MS + 1;
    expect(
      checkAgentAuthorization(request({ validUntil: tooLong, agentName: hlBotAgentName(tooLong) })),
    ).toBe("validity_out_of_range");
    expect(
      checkAgentAuthorization(
        request({ kind: "rotate", validUntil: tooLong, agentName: hlBotAgentName(tooLong) }),
      ),
    ).toBe("validity_out_of_range");
    const revokeOk = ISSUED + REVOKE_MAX_VALIDITY_MS;
    expect(
      checkAgentAuthorization(
        request({ kind: "revoke", validUntil: revokeOk, agentName: hlBotAgentName(revokeOk) }),
      ),
    ).toBeNull();
    expect(
      checkAgentAuthorization(
        request({
          kind: "revoke",
          validUntil: revokeOk + 1,
          agentName: hlBotAgentName(revokeOk + 1),
        }),
      ),
    ).toBe("validity_out_of_range");
    expect(
      checkAgentAuthorization(request({ validUntil: ISSUED, agentName: hlBotAgentName(ISSUED) })),
    ).toBe("validity_out_of_range");
  });

  it("HL agentName 必须是 `sigla-bot valid_until <validUntil>`", () => {
    expect(hlBotAgentName(1_234)).toBe("sigla-bot valid_until 1234");
    expect(checkAgentAuthorization(request({ agentName: "sigla-mobile" }))).toBe(
      "agent_name_mismatch",
    );
  });
});

describe("agentListedLive（就绪判定按 validUntil > now 自己过滤 extraAgents）", () => {
  const address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
  it("在列且未过期 ⇒ true；地址大小写不敏感；validUntil null = 不过期", () => {
    expect(
      agentListedLive(
        [{ address, name: "sigla-bot", validUntil: 2_000 }],
        address.toLowerCase(),
        1_999,
      ),
    ).toBe(true);
    expect(
      agentListedLive([{ address, name: "sigla-bot", validUntil: null }], address, 9_999),
    ).toBe(true);
  });

  it("过期项仍在列 ⇒ false；不在列 ⇒ false", () => {
    expect(
      agentListedLive([{ address, name: "sigla-bot", validUntil: 2_000 }], address, 2_000),
    ).toBe(false);
    expect(agentListedLive([], address, 0)).toBe(false);
  });
});

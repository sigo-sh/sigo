import { describe, expect, it } from "vitest";

import {
  currentDelegation,
  DELEGATION_RENEWAL_NOTICE_MS,
  DELEGATION_STATUSES,
  delegationKeyDestroyed,
  delegationUsable,
  isDelegationTerminal,
  nextDelegation,
  signingDelegation,
  type Delegation,
  type DelegationEvent,
  type DelegationStatus,
} from "./delegation";

function delegation(status: DelegationStatus, validUntil = 2_000): Delegation {
  return {
    id: "d1",
    venue: "hl",
    network: "testnet",
    principal: "0xmaster",
    delegateAddress: "0xagent",
    scope: "l1_actions",
    validUntil,
    status,
    endReason: null,
    createdAt: "2026-10-31T00:00:00.000Z",
    updatedAt: "2026-10-31T00:00:00.000Z",
    activatedAt: null,
    lastSubmitFailure: null,
  };
}

describe("nextDelegation", () => {
  it("主路径 requested → submitted → active → revoking → revoked", () => {
    expect(nextDelegation(delegation("requested"), { type: "submit" })).toEqual({
      status: "submitted",
      endReason: null,
    });
    expect(nextDelegation(delegation("submitted"), { type: "confirm" })?.status).toBe("active");
    expect(nextDelegation(delegation("active"), { type: "revoke" })?.status).toBe("revoking");
    expect(nextDelegation(delegation("revoking"), { type: "revoked" })).toEqual({
      status: "revoked",
      endReason: "revoked",
    });
  });

  it("expire 的合法来源随原因", () => {
    const cases: [DelegationStatus, DelegationEvent, boolean][] = [
      ["requested", { type: "expire", reason: "request_expired" }, true],
      ["submitted", { type: "expire", reason: "request_expired" }, true],
      ["active", { type: "expire", reason: "request_expired" }, false],
      ["submitted", { type: "expire", reason: "submit_rejected" }, true],
      ["active", { type: "expire", reason: "submit_rejected" }, false],
      ["requested", { type: "expire", reason: "submit_rejected" }, true],
      ["active", { type: "expire", reason: "validity_ended" }, true],
      ["revoking", { type: "expire", reason: "validity_ended" }, false],
      ["requested", { type: "expire", reason: "validity_ended" }, false],
      ["active", { type: "expire", reason: "rotated" }, true],
      ["submitted", { type: "expire", reason: "rotated" }, false],
    ];
    for (const [from, event, ok] of cases) {
      const next = nextDelegation(delegation(from), event);
      expect(next === null ? null : next, `${from} ${JSON.stringify(event)}`).toEqual(
        ok && event.type === "expire" ? { status: "expired", endReason: event.reason } : null,
      );
    }
  });

  it("HL 明确没收下 ⇒ submitted 退回 requested（等重签）", () => {
    expect(nextDelegation(delegation("submitted"), { type: "reject" })?.status).toBe("requested");
    expect(nextDelegation(delegation("active"), { type: "reject" })).toBeNull();
  });

  it("submitted 也能撤销（HL 可能已收下，要顶替收口）", () => {
    expect(nextDelegation(delegation("submitted"), { type: "revoke" })?.status).toBe("revoking");
  });

  it("非法迁移回 null：跳步、倒退、终态再动", () => {
    expect(nextDelegation(delegation("requested"), { type: "confirm" })).toBeNull();
    expect(nextDelegation(delegation("active"), { type: "submit" })).toBeNull();
    expect(nextDelegation(delegation("requested"), { type: "revoke" })).toBeNull();
    expect(nextDelegation(delegation("active"), { type: "revoked" })).toBeNull();
    for (const terminal of ["revoked", "expired"] as const) {
      for (const event of [
        { type: "submit" },
        { type: "confirm" },
        { type: "revoke" },
        { type: "revoked" },
        { type: "expire", reason: "validity_ended" },
      ] as const satisfies readonly DelegationEvent[]) {
        expect(nextDelegation(delegation(terminal), event)).toBeNull();
      }
    }
  });
});

describe("状态谓词", () => {
  it("终态只有 revoked / expired；key 已销毁 = 终态 + revoking", () => {
    expect(DELEGATION_STATUSES.filter(isDelegationTerminal)).toEqual(["revoked", "expired"]);
    expect(DELEGATION_STATUSES.filter(delegationKeyDestroyed)).toEqual([
      "revoking",
      "revoked",
      "expired",
    ]);
  });

  it("能签名 = active 且未到 validUntil", () => {
    expect(delegationUsable(delegation("active", 2_000), 1_999)).toBe(true);
    expect(delegationUsable(delegation("active", 2_000), 2_000)).toBe(false);
    expect(delegationUsable(delegation("submitted", 2_000), 1_000)).toBe(false);
  });
});

describe("signingDelegation（写管线选 key，rotate 暂停写单）", () => {
  const old = delegation("active", 2_000);
  const renewal = (status: DelegationStatus): Delegation => ({
    ...delegation(status, 9_000),
    id: "d2",
    delegateAddress: "0xnew",
  });

  it("只有 active ⇒ 它；续签请求还没签 ⇒ 旧 key 照用", () => {
    expect(signingDelegation([old], "hl", 1_000)?.id).toBe("d1");
    expect(signingDelegation([old, renewal("requested")], "hl", 1_000)?.id).toBe("d1");
  });

  it("续签已提交、链上未核实 ⇒ null（暂停写单）", () => {
    expect(signingDelegation([old, renewal("submitted")], "hl", 1_000)).toBeNull();
  });

  it("到期 / 撤销中 / 别的 venue 都不给", () => {
    expect(signingDelegation([old], "hl", 2_000)).toBeNull();
    expect(signingDelegation([delegation("revoking")], "hl", 1_000)).toBeNull();
  });
});

describe("currentDelegation（授权卡读模型）", () => {
  const at = (d: Delegation, createdAt: string): Delegation => ({ ...d, createdAt });

  it("没有 / 只剩终态 ⇒ none", () => {
    expect(currentDelegation([], "hl", 1_000)).toEqual({
      phase: "none",
      delegation: null,
      expiringSoon: false,
      turningOff: false,
    });
    expect(
      currentDelegation([delegation("expired"), delegation("revoked")], "hl", 1_000).phase,
    ).toBe("none");
  });

  it("requested（还没签）⇒ none 可续签；submitted ⇒ confirming；active 未到期 ⇒ active；revoking ⇒ none", () => {
    expect(currentDelegation([delegation("requested")], "hl", 1_000)).toMatchObject({
      phase: "none",
      delegation: { status: "requested" },
    });
    expect(currentDelegation([delegation("submitted")], "hl", 1_000).phase).toBe("confirming");
    expect(currentDelegation([delegation("active")], "hl", 1_000).phase).toBe("active");
    expect(currentDelegation([delegation("revoking")], "hl", 1_000)).toMatchObject({
      phase: "none",
      delegation: null,
      turningOff: true,
    });
  });

  it("active 但已过 validUntil ⇒ none（到期静默停写）", () => {
    expect(currentDelegation([delegation("active", 1_000)], "hl", 1_000)).toEqual({
      phase: "none",
      delegation: null,
      expiringSoon: false,
      turningOff: false,
    });
  });

  it("续签：新请求未签仍显示旧的 active；已提交 ⇒ confirming", () => {
    const old = at(delegation("active"), "2026-10-01T00:00:00.000Z");
    const fresh = (status: DelegationStatus) =>
      at({ ...delegation(status, 9_000), id: "d2" }, "2026-10-31T00:00:00.000Z");
    expect(currentDelegation([old, fresh("requested")], "hl", 1_000).delegation?.id).toBe("d1");
    expect(currentDelegation([old, fresh("submitted")], "hl", 1_000)).toMatchObject({
      phase: "confirming",
      delegation: { id: "d2" },
    });
  });

  it("离到期 ≤ 7 天 ⇒ expiringSoon", () => {
    const validUntil = 10 * DELEGATION_RENEWAL_NOTICE_MS;
    const active = [delegation("active", validUntil)];
    expect(
      currentDelegation(active, "hl", validUntil - DELEGATION_RENEWAL_NOTICE_MS - 1).expiringSoon,
    ).toBe(false);
    expect(
      currentDelegation(active, "hl", validUntil - DELEGATION_RENEWAL_NOTICE_MS).expiringSoon,
    ).toBe(true);
  });
});

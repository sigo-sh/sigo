// 手机端编排（SIGLA-1828 / 1829）：签发 → 签名 → builder fee 先提交 → 签名交回 DO；任一步失败即停。停用：签不成就放弃。
import { describe, expect, it, vi } from "vitest";

import type { Delegation } from "../../domain/entities/delegation";
import type { AttestedAgentAuthorization } from "../../domain/value-objects/agentAuthorization";
import {
  DelegationError,
  type SignedAgentApproval,
} from "../../infrastructure/client/delegationApi";
import {
  activateDelegation,
  revokeDelegation,
  type DelegationEndpoints,
  type RevokeEndpoints,
} from "./activateDelegation";

const ATTESTED = { request: { requestId: "r1" } } as AttestedAgentAuthorization;
const SIGNED = { nonce: 1 } as SignedAgentApproval;
const ACTIVE = { id: "d1", status: "active" } as Delegation;

function endpoints(log: string[]): DelegationEndpoints {
  return {
    issue: () => {
      log.push("issue");
      return Promise.resolve(ATTESTED);
    },
    submit: (requestId, signed) => {
      log.push(`submit:${requestId}:${signed.nonce}`);
      return Promise.resolve(ACTIVE);
    },
  };
}

describe("activateDelegation", () => {
  it("builder fee 已批：签发 → 签名 → 提交", async () => {
    const log: string[] = [];
    const sign = vi.fn(() => Promise.resolve({ approval: SIGNED, submitBuilderFee: null }));

    expect(await activateDelegation(endpoints(log), sign)).toBe(ACTIVE);
    expect(sign).toHaveBeenCalledWith(ATTESTED);
    expect(log).toEqual(["issue", "submit:r1:1"]);
  });

  it("builder fee 同批签了：先本机提交它，再把 approveAgent 交回 DO", async () => {
    const log: string[] = [];
    const submitBuilderFee = () => {
      log.push("builderFee");
      return Promise.resolve();
    };

    await activateDelegation(endpoints(log), () =>
      Promise.resolve({ approval: SIGNED, submitBuilderFee }),
    );
    expect(log).toEqual(["issue", "builderFee", "submit:r1:1"]);
  });

  it("签名被取消 / builder fee 提交失败 ⇒ 不交回 DO", async () => {
    const log: string[] = [];
    await expect(
      activateDelegation(endpoints(log), () => Promise.reject(new Error("cancelled"))),
    ).rejects.toThrow("cancelled");
    await expect(
      activateDelegation(endpoints(log), () =>
        Promise.resolve({
          approval: SIGNED,
          submitBuilderFee: () => Promise.reject(new Error("must deposit")),
        }),
      ),
    ).rejects.toThrow("must deposit");
    expect(log).toEqual(["issue", "issue"]);
  });

  it("authorize 闸先于 builder fee；闸抛 ⇒ builder fee 与 DO 都不提交（SIGLA-2117）", async () => {
    const log: string[] = [];
    const submitBuilderFee = () => {
      log.push("builderFee");
      return Promise.resolve();
    };
    const sign = () => Promise.resolve({ approval: SIGNED, submitBuilderFee });
    const authorize = (requestId: string, signed: SignedAgentApproval) => {
      log.push(`authorize:${requestId}:${signed.nonce}`);
      return Promise.resolve();
    };
    await activateDelegation({ ...endpoints(log), authorize }, sign);
    expect(log).toEqual(["issue", "authorize:r1:1", "builderFee", "submit:r1:1"]);

    log.length = 0;
    await expect(
      activateDelegation(
        { ...endpoints(log), authorize: () => Promise.reject(new Error("expired")) },
        sign,
      ),
    ).rejects.toThrow("expired");
    expect(log).toEqual(["issue"]);
  });

  it("地址被占用 ⇒ 照服务端重签发的请求再签一次", async () => {
    const log: string[] = [];
    const reissued = { request: { requestId: "r2" } } as AttestedAgentAuthorization;
    let first = true;
    const flaky: DelegationEndpoints = {
      issue: endpoints(log).issue,
      submit: (requestId, signed) => {
        log.push(`submit:${requestId}:${signed.nonce}`);
        if (first) {
          first = false;
          return Promise.reject(new DelegationError("agent_already_used", reissued));
        }
        return Promise.resolve(ACTIVE);
      },
    };
    const sign = vi.fn(() => Promise.resolve({ approval: SIGNED, submitBuilderFee: null }));
    expect(await activateDelegation(flaky, sign)).toBe(ACTIVE);
    expect(sign).toHaveBeenLastCalledWith(reissued);
    expect(log).toEqual(["issue", "submit:r1:1", "submit:r2:1"]);
  });
});

describe("revokeDelegation", () => {
  const REVOKE = { request: { requestId: "rv" } } as AttestedAgentAuthorization;

  function revokeEndpoints(log: string[], request: AttestedAgentAuthorization | null) {
    return {
      revoke: () => {
        log.push("revoke");
        return Promise.resolve(request);
      },
      submit: (requestId: string) => {
        log.push(`submit:${requestId}`);
        return Promise.reject(new DelegationError("rejected"));
      },
      abandon: (requestId: string) => {
        log.push(`abandon:${requestId}`);
        return Promise.resolve(ACTIVE);
      },
    } satisfies RevokeEndpoints;
  }

  it("签好交回；交回后 HL 拒绝不再抛（DO 已收口）", async () => {
    const log: string[] = [];
    await revokeDelegation(revokeEndpoints(log, REVOKE), () =>
      Promise.resolve({ approval: SIGNED, submitBuilderFee: null }),
    );
    expect(log).toEqual(["revoke", "submit:rv"]);
  });

  it("HL 仍在注销旧地址 ⇒ 照抛（稍后可再签同一份撤销请求）", async () => {
    const log: string[] = [];
    const endpoints = {
      ...revokeEndpoints(log, REVOKE),
      submit: () => Promise.reject(new DelegationError("pending_agent_removal")),
    };
    await expect(
      revokeDelegation(endpoints, () =>
        Promise.resolve({ approval: SIGNED, submitBuilderFee: null }),
      ),
    ).rejects.toMatchObject({ failure: "pending_agent_removal" });
  });

  it("签名取消 / 失败 ⇒ 放弃后原样抛", async () => {
    const log: string[] = [];
    await expect(
      revokeDelegation(revokeEndpoints(log, REVOKE), () => Promise.reject(new Error("cancelled"))),
    ).rejects.toThrow("cancelled");
    expect(log).toEqual(["revoke", "abandon:rv"]);
  });

  it("没有链上授权要收口 ⇒ 不弹确认面", async () => {
    const log: string[] = [];
    const sign = vi.fn();
    await revokeDelegation(revokeEndpoints(log, null), sign);
    expect(sign).not.toHaveBeenCalled();
    expect(log).toEqual(["revoke"]);
  });
});

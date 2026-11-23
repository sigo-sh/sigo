// 委托授权端点的客户端（SIGLA-1828）：解码只留契约字段（金库按请求原文重算 digest，多一个键就拒）、失败码归一。
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  abandonDelegation,
  DelegationError,
  fetchDelegations,
  issueDelegation,
  revokeDelegationRequest,
  submitDelegation,
  type SignedAgentApproval,
} from "./delegationApi";

const ORIGIN = "https://bot.test";
const REQUEST = {
  venue: "hl",
  network: "testnet",
  master: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  agentAddress: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  kind: "activate",
  agentName: "sigla-bot valid_until 1800432060000",
  validUntil: 1_800_432_060_000,
  issuedAt: 1_792_656_060_000,
  expiresAt: 1_792_656_660_000,
  requestId: "r1",
};
const ATTESTED = { request: REQUEST, attestation: `0x${"ab".repeat(65)}`, attester: "0xc0c6" };
const DELEGATION = {
  id: "d1",
  venue: "hl",
  network: "testnet",
  principal: REQUEST.master,
  delegateAddress: REQUEST.agentAddress,
  scope: "l1_actions",
  validUntil: REQUEST.validUntil,
  status: "active",
  endReason: null,
  createdAt: "2026-10-31T00:00:00.000Z",
  updatedAt: "2026-10-31T00:00:00.000Z",
  activatedAt: "2026-10-31T00:00:01.000Z",
  lastSubmitFailure: null,
};
const SIGNED: SignedAgentApproval = {
  action: {
    type: "approveAgent",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    agentAddress: REQUEST.agentAddress,
    agentName: REQUEST.agentName,
    nonce: 1,
  },
  nonce: 1,
  signature: { r: `0x${"1".repeat(64)}`, s: `0x${"2".repeat(64)}`, v: 27 },
};

function respond(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request) => {
      calls.push({ url: input.url, init: input });
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("delegationApi", () => {
  it("GET /delegations：实体 + 续签请求；请求只留契约里的 10 个字段", async () => {
    respond(200, {
      delegations: [DELEGATION],
      pendingRequest: { ...ATTESTED, request: { ...REQUEST, debug: "x" } },
    });

    const view = await fetchDelegations(ORIGIN, "token");

    expect(view.delegations).toEqual([DELEGATION]);
    expect(view.pendingRequest?.request).toEqual(REQUEST);
  });

  it("lastSubmitFailure：名额满解出；旧服务端缺字段当没有；坏形状整份拒", async () => {
    respond(200, {
      delegations: [{ ...DELEGATION, lastSubmitFailure: { reason: "agent_limit_reached", at: 5 } }],
      pendingRequest: null,
    });
    expect((await fetchDelegations(ORIGIN, "token")).delegations[0]?.lastSubmitFailure).toEqual({
      reason: "agent_limit_reached",
      at: 5,
    });

    const { lastSubmitFailure: _dropped, ...legacy } = DELEGATION;
    respond(200, { delegations: [legacy], pendingRequest: null });
    expect((await fetchDelegations(ORIGIN, "token")).delegations[0]?.lastSubmitFailure).toBeNull();

    respond(200, {
      delegations: [{ ...DELEGATION, lastSubmitFailure: { reason: "nope", at: 5 } }],
      pendingRequest: null,
    });
    await expect(fetchDelegations(ORIGIN, "token")).rejects.toThrow(DelegationError);
  });

  it("签发回 attested 请求；坏签名形状当坏响应", async () => {
    respond(201, { request: ATTESTED, delegation: { ...DELEGATION, status: "requested" } });
    expect(await issueDelegation(ORIGIN, "token")).toEqual(ATTESTED);

    respond(201, { request: { ...ATTESTED, attestation: "0x12" } });
    await expect(issueDelegation(ORIGIN, "token")).rejects.toThrow(DelegationError);
  });

  it("提交：签名原样 POST 到请求的 submit 端点，回实体", async () => {
    const calls = respond(200, { delegation: DELEGATION });

    expect(await submitDelegation(ORIGIN, "token", "r/1", SIGNED)).toEqual(DELEGATION);
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/delegations/requests/r%2F1/submit`);
  });

  it("失败码归一：服务端码 → 可操作失败；401 → session_invalid；其余 503 → access_denied", async () => {
    const cases: [number, unknown, string][] = [
      [422, { error: "ACCOUNT_NOT_FUNDED" }, "account_not_funded"],
      [422, { error: "AGENT_ALREADY_USED" }, "agent_already_used"],
      [409, { error: "REQUEST_IN_FLIGHT" }, "request_in_flight"],
      [403, { error: "PHONE_REQUIRED" }, "phone_required"],
      [503, { error: "VENUE_UNAVAILABLE" }, "venue_unavailable"],
      [503, { error: "PAUSED" }, "access_denied"],
      [401, { error: "UNAUTHORIZED" }, "session_invalid"],
      [500, null, "unknown"],
    ];
    for (const [status, body, failure] of cases) {
      respond(status, body);
      await expect(submitDelegation(ORIGIN, "token", "r1", SIGNED)).rejects.toMatchObject({
        failure,
      });
    }
  });

  it("地址被占用：错误体带服务端已重签发的请求 ⇒ 挂在错误上", async () => {
    respond(422, { error: "AGENT_ALREADY_USED", request: { ...ATTESTED, extra: 1 } });
    await expect(submitDelegation(ORIGIN, "token", "r1", SIGNED)).rejects.toMatchObject({
      failure: "agent_already_used",
      reissued: ATTESTED,
    });
  });

  it("撤销：回撤销请求或 null；放弃：POST 到请求的 abandon 端点，回实体", async () => {
    const revokeRequest = { ...ATTESTED, request: { ...REQUEST, kind: "revoke" } };
    const calls = respond(200, { request: revokeRequest });
    expect(await revokeDelegationRequest(ORIGIN, "token")).toEqual(revokeRequest);
    expect(calls[0]?.url).toBe(`${ORIGIN}/v1/delegations/hl/revoke`);
    respond(200, { request: null });
    expect(await revokeDelegationRequest(ORIGIN, "token")).toBeNull();
    respond(200, {});
    await expect(revokeDelegationRequest(ORIGIN, "token")).rejects.toThrow(DelegationError);

    const revoked = { ...DELEGATION, status: "revoked", endReason: "revoked" };
    const abandon = respond(200, { delegation: revoked });
    expect(await abandonDelegation(ORIGIN, "token", "r1")).toEqual(revoked);
    expect(abandon[0]?.url).toBe(`${ORIGIN}/v1/delegations/requests/r1/abandon`);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  parseAttestationKey,
  recoverAttester,
} from "../../infrastructure/crypto/agentAuthorizationAttestation";
import {
  deriveDelegationKek,
  withDelegateAccount,
} from "../../infrastructure/crypto/delegationKeyCustody";
import { FAKE_MASTER_ADDRESS, FAKE_MASTER_PRIVATE_KEY } from "../../testing/agentApprovalSigner";
import {
  activated,
  ATTESTATION_KEY,
  DELEGATE_ADDRESS,
  DELEGATE_KEY,
  harness,
  issued,
  KEK_SECRET,
  OWNER,
  signAgentApprovalForTest,
  signAndSubmit,
} from "./__fixtures__/delegationServiceHarness";
import { SUBMITTED_GRACE_MS } from "./DelegationService";

// 签发 / 提交 / 巡检 / key 不出 DO（SIGLA-1827；续签 / 撤销 / 到期见 `DelegationService.renewal.integration.test.ts`）。

afterEach(() => {
  vi.restoreAllMocks();
});

describe("issue：签发 attested 请求", () => {
  it("请求字段、约束与 attestation 签名可验；实体 requested、key 已加密落库", async () => {
    const h = harness();
    const { request, delegation } = await issued(h);
    const now = Date.parse("2026-10-31T00:00:00.000Z");
    expect(request.request).toMatchObject({
      venue: "hl",
      network: "testnet",
      master: FAKE_MASTER_ADDRESS,
      agentAddress: DELEGATE_ADDRESS,
      kind: "activate",
      agentName: `sigla-bot valid_until ${now + 90 * 86_400_000}`,
      validUntil: now + 90 * 86_400_000,
      issuedAt: now,
      expiresAt: now + 10 * 60_000,
    });
    expect(request.attester).toBe(parseAttestationKey(ATTESTATION_KEY).address);
    expect(await recoverAttester(request.request, request.attestation)).toBe(request.attester);
    expect(delegation).toMatchObject({
      id: request.request.requestId,
      status: "requested",
      principal: FAKE_MASTER_ADDRESS,
      delegateAddress: DELEGATE_ADDRESS,
      scope: "l1_actions",
    });
    expect(h.repos.delegations.getSealedKey(delegation.id)).not.toBeNull();
    expect(h.armed.at(-1)).toBe(request.request.expiresAt);
  });

  it("每所有者至多一个未完结请求：requested 时再签发原样返回同一份；在途时拒", async () => {
    const h = harness();
    const first = await issued(h);
    const again = await issued(h);
    expect(again.request).toEqual(first.request);
    expect(h.repos.delegations.list()).toHaveLength(1);

    h.gateway.answer = "throw";
    await h.service.submit({
      requestId: first.request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, first.request.request),
    });
    expect(await h.service.issue({ venue: "hl", master: FAKE_MASTER_ADDRESS })).toEqual({
      ok: false,
      error: "request_in_flight",
    });
  });

  it("已有 active 委托 ⇒ 签发续签（rotate）：换新地址，旧 key 照常可签", async () => {
    const h = harness();
    const old = await activated(h);
    const { request, delegation } = await issued(h);
    expect(request.request.kind).toBe("rotate");
    expect(delegation.delegateAddress).not.toBe(old.delegateAddress);
    expect(h.service.signing("hl")?.id).toBe(old.id);
  });
});

describe("submit：核签名者与 payload 后提交", () => {
  it("签名者 = master、payload = 请求 ⇒ POST /exchange、extraAgents 核到 ⇒ active；请求清空、key 仍在、挂到期巡检", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.lagReads = 1;
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    const result = await h.service.submit({
      requestId: request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body,
    });
    expect(result).toMatchObject({ ok: true, delegation: { status: "active" } });
    expect(h.gateway.submitted).toEqual([body]);
    expect(h.service.view().pendingRequest).toBeNull();
    expect(h.repos.delegations.openRequest()).toBeNull();
    expect(h.service.activeNetwork("hl")).toBe("testnet");
    // 最近的到期点 = 到期前 7 天的续签提醒
    expect(h.armed.at(-1)).toBe(request.request.validUntil - 7 * 86_400_000);

    // 解密签名口能用这把 key（写管线执行阶段才会走这里）。
    const dek = h.repos.delegations.getDek()!;
    const sealed = h.repos.delegations.getSealedKey(request.request.requestId)!;
    const ring = { current: await deriveDelegationKek(KEK_SECRET) };
    const address = await withDelegateAccount(
      ring,
      dek,
      sealed,
      { ownerId: OWNER, venue: "hl", network: "testnet", address: DELEGATE_ADDRESS },
      async (account) => account.address.toLowerCase(),
    );
    expect(address).toBe(DELEGATE_ADDRESS);
    // AAD 绑所有者：挪到别的所有者解不开。
    await expect(
      withDelegateAccount(
        ring,
        dek,
        sealed,
        { ownerId: "someone-else", venue: "hl", network: "testnet", address: DELEGATE_ADDRESS },
        async () => "never",
      ),
    ).rejects.toThrow();
  });

  it("签名者不是 master / 地址被换 / 名字被换 / nonce 出窗 ⇒ 拒，不提交、状态不动", async () => {
    const h = harness();
    const { request } = await issued(h);
    const other = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as const;
    const cases = [
      [await signAgentApprovalForTest(other, request.request), "signer_mismatch"],
      [
        await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
          agentAddress: "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65",
        }),
        "payload_mismatch",
      ],
      [
        await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, {
          ...request.request,
          agentName: "sigla-mobile",
        }),
        "payload_mismatch",
      ],
      [
        await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
          nonce: request.request.issuedAt - 120_000,
        }),
        "nonce_out_of_window",
      ],
      [{ action: { type: "order" } }, "invalid_payload"],
    ] as const;
    for (const [body, error] of cases) {
      const result = await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body,
      });
      expect(result.ok ? null : result.error).toBe(error);
    }
    expect(h.gateway.submitted).toEqual([]);
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("requested");
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65",
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
      }),
    ).toEqual({ ok: false, error: "request_not_found" });
  });

  it("HL 回 Extra agent already used ⇒ 弃 key（expired / submit_rejected，密文已销毁）+ 重签发同 kind 新地址", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.answer = { ok: false, reason: "agent_already_used" };
    const result = await signAndSubmit(h, request.request);
    expect(result).toMatchObject({
      ok: false,
      error: "agent_already_used",
      delegation: { status: "expired", endReason: "submit_rejected" },
    });
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).toBeNull();
    const reissued = !result.ok ? result.reissued : undefined;
    expect(reissued?.request).toMatchObject({ kind: "activate", master: FAKE_MASTER_ADDRESS });
    expect(reissued?.request.agentAddress).not.toBe(request.request.agentAddress);
    expect(await recoverAttester(reissued!.request, reissued!.attestation)).toBe(
      reissued!.attester,
    );
    // 新请求就是唯一的未完结请求，手机照它重签即可激活
    expect(h.service.view().pendingRequest).toEqual(reissued);
    h.gateway.answer = { ok: true };
    expect(await signAndSubmit(h, reissued!.request)).toMatchObject({
      ok: true,
      delegation: { status: "active" },
    });
  });

  it("其它拒绝（如账户没入金）不动状态，可用新 nonce 重签重提", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.answer = { ok: false, reason: "account_not_funded" };
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body,
      }),
    ).toMatchObject({
      ok: false,
      error: "account_not_funded",
      delegation: { status: "requested", lastSubmitFailure: null },
    });
    h.gateway.answer = { ok: true };
    // HL 被拒的 nonce 也算用过：原样重发会被拒，手机重签（新 nonce）
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body,
      }),
    ).toMatchObject({
      ok: false,
      error: "rejected",
      delegation: { status: "requested", lastSubmitFailure: { reason: "rejected" } },
    });
    expect(await signAndSubmit(h, request.request)).toMatchObject({
      ok: true,
      delegation: { status: "active" },
    });
  });

  it("HL 名额满退回 requested 并记下 agent_limit_reached；再次签发清空；重签成功后也不再带失败", async () => {
    const h = harness();
    const { request, delegation } = await issued(h);
    const detail =
      "Too many extra agents for cumulative volume traded. Current limit is 3. Agent 0xabc";
    h.gateway.answer = { ok: false, reason: "agent_limit_reached", detail };
    const failed = await signAndSubmit(h, request.request);
    expect(failed).toMatchObject({
      ok: false,
      error: "agent_limit_reached",
      detail,
      delegation: {
        id: delegation.id,
        status: "requested",
        lastSubmitFailure: { reason: "agent_limit_reached", at: h.now().getTime() },
      },
    });
    expect(JSON.stringify(failed.ok ? null : failed.delegation)).not.toContain(detail);
    expect(h.service.view().delegations[0]?.lastSubmitFailure).toEqual({
      reason: "agent_limit_reached",
      at: h.now().getTime(),
    });

    const again = await h.service.issue({ venue: "hl", master: FAKE_MASTER_ADDRESS });
    expect(again.ok && again.delegation.id).toBe(delegation.id);
    expect(again.ok && again.delegation.lastSubmitFailure).toBeNull();
    expect(h.service.view().delegations[0]?.lastSubmitFailure).toBeNull();

    h.repos.delegations.recordSubmitFailure(delegation.id, { reason: "rejected", at: 1 });
    h.gateway.answer = { ok: true };
    expect(await signAndSubmit(h, request.request)).toMatchObject({
      ok: true,
      delegation: { status: "active", lastSubmitFailure: null },
    });
  });

  it("网络失败 = 结果未知 ⇒ submitted；巡检核到 agent 即 active", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.answer = "throw";
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body,
      }),
    ).toMatchObject({ ok: false, error: "venue_unavailable", delegation: { status: "submitted" } });
    expect(h.venueErrors).toEqual(["submit:network down"]);
    h.gateway.list(DELEGATE_ADDRESS);
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("active");
  });

  it("submitted 过了请求期：宽限内 / 核链失败都不销毁；宽限后明确不是 agent 才 expired", async () => {
    const h = harness();
    const { request } = await issued(h);
    const id = request.request.requestId;
    h.gateway.answer = "throw";
    await h.service.submit({
      requestId: id,
      master: FAKE_MASTER_ADDRESS,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
    });
    h.tick(10 * 60_000);
    await h.service.sweep();
    expect(h.repos.delegations.get(id)?.status).toBe("submitted");
    // 宽限中挂的是宽限终点，不挂过去的时刻。
    expect(h.armed.at(-1)).toBe(request.request.expiresAt + SUBMITTED_GRACE_MS);

    h.tick(SUBMITTED_GRACE_MS);
    h.gateway.listFails = true;
    await h.service.sweep();
    expect(h.repos.delegations.get(id)?.status).toBe("submitted");
    expect(h.venueErrors.at(-1)).toBe("confirm:info down");
    expect(h.armed.at(-1)).toBe(Date.parse("2026-10-31T00:00:00.000Z") + 15 * 60_000 + 60_000);

    h.gateway.listFails = false;
    await h.service.sweep();
    expect(h.repos.delegations.get(id)).toMatchObject({
      status: "expired",
      endReason: "request_expired",
    });
    expect(h.repos.delegations.getSealedKey(id)).toBeNull();
  });

  it("并发：/exchange 在途时到期巡检进来，排在提交之后，不会抢先销毁 key", async () => {
    const h = harness();
    const { request } = await issued(h);
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    let sweep: Promise<void> | null = null;
    h.gateway.duringSubmit = async () => {
      h.tick(10 * 60_000); // 往返期间请求恰好过期
      sweep = h.service.sweep();
    };
    const result = await h.service.submit({
      requestId: request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body,
    });
    await sweep;
    expect(result).toMatchObject({ ok: true, delegation: { status: "active" } });
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("active");
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).not.toBeNull();
  });
});

describe("sweep：到期销毁 key", () => {
  it("请求过期未签 ⇒ expired / request_expired，key 与请求都销毁，撤掉巡检", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.tick(10 * 60_000);
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)).toMatchObject({
      status: "expired",
      endReason: "request_expired",
    });
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).toBeNull();
    expect(h.repos.delegations.openRequest()).toBeNull();
    expect(h.armed.at(-1)).toBeNull();
    // 过期后提交同一份签名：请求已不在。
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
      }),
    ).toEqual({ ok: false, error: "request_not_found" });
  });

  it("过期瞬间提交 ⇒ request_expired 且销毁 key", async () => {
    const h = harness();
    const { request } = await issued(h);
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
      nonce: request.request.issuedAt,
    });
    h.tick(10 * 60_000);
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body,
      }),
    ).toMatchObject({ ok: false, error: "request_expired", delegation: { status: "expired" } });
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).toBeNull();
  });

  it("active 过了 validUntil ⇒ expired / validity_ended，读网络退回 null", async () => {
    const h = harness();
    const { request } = await issued(h);
    await h.service.submit({
      requestId: request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
    });
    h.tick(90 * 86_400_000);
    expect(h.service.activeNetwork("hl")).toBeNull();
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)).toMatchObject({
      status: "expired",
      endReason: "validity_ended",
    });
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).toBeNull();
  });
});

describe("🔒 key 材料不出 DO", () => {
  it("签发 / 提交 / 巡检全程：返回值、视图与日志里都没有委托私钥、DEK、KEK、attestation 私钥", async () => {
    const logs: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args);
      });
    }
    const h = harness();
    const issuedResult = await issued(h);
    const submitResult = await h.service.submit({
      requestId: issuedResult.request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, issuedResult.request.request),
    });
    await h.service.sweep();
    const surfaced = JSON.stringify([
      issuedResult,
      submitResult,
      h.service.view(),
      logs,
    ]).toLowerCase();

    const secrets = [
      DELEGATE_KEY.slice(2),
      ATTESTATION_KEY.slice(2),
      KEK_SECRET.split(":")[1]!,
      hex(h.repos.delegations.getDek()!.dekWrapped),
    ];
    for (const secret of secrets) expect(surfaced).not.toContain(secret.toLowerCase());
    // 落库的只有密文：私钥原文不在任何一列。
    const dump = JSON.stringify(
      h.storage.db.prepare("SELECT * FROM te_delegations").all(),
      (_key, value: unknown) => (value instanceof Uint8Array ? hex(value) : value),
    );
    expect(dump).not.toContain(DELEGATE_KEY.slice(2));
  });
});

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

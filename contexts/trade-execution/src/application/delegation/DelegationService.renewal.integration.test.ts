import { describe, expect, it } from "vitest";

import { recoverAttester } from "../../infrastructure/crypto/agentAuthorizationAttestation";
import { FAKE_MASTER_ADDRESS, FAKE_MASTER_PRIVATE_KEY } from "../../testing/agentApprovalSigner";
import {
  activated,
  DELEGATE_ADDRESS,
  harness,
  issued,
  signAgentApprovalForTest,
  signAndSubmit,
} from "./__fixtures__/delegationServiceHarness";
import { MAX_SUBMIT_RETRIES, submitRetryDelayMs } from "./DelegationService";

// 续签 / 撤销 / 到期 / pending agent removal（SIGLA-1829，ADR-0188 §2.3 / §2.4；HL 行为见
// docs/spikes/bot-delegation-pending-removal/FINDINGS.md）。主缝同 `DelegationService.integration.test.ts`。

describe("就绪判定：按 validUntil > now 自己过滤 extraAgents", () => {
  it("新地址在列但已过期 ⇒ 不算生效，留 submitted", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.answer = "throw";
    await signAndSubmit(h, request.request);
    h.gateway.list(DELEGATE_ADDRESS, Date.parse("2026-10-31T00:00:00.000Z"));
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("submitted");
    h.gateway.list(DELEGATE_ADDRESS, request.request.validUntil);
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("active");
  });
});

describe("rotate：续签换 key", () => {
  it("提交后链上未核实 ⇒ 暂停写单；核到新地址 ⇒ 切新 key、旧委托 expired(rotated) 且旧 key 销毁", async () => {
    const h = harness();
    const old = await activated(h);
    const { request } = await issued(h);
    h.gateway.lagReads = 10;
    const result = await signAndSubmit(h, request.request);
    expect(result).toMatchObject({ ok: true, delegation: { status: "submitted" } });
    expect(h.service.signing("hl")).toBeNull();
    // 旧委托仍 active（链上可能还没顶替），但写单已停
    expect(h.repos.delegations.get(old.id)?.status).toBe("active");

    h.gateway.lagReads = 0;
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("active");
    expect(h.repos.delegations.get(old.id)).toMatchObject({
      status: "expired",
      endReason: "rotated",
    });
    expect(h.repos.delegations.getSealedKey(old.id)).toBeNull();
    expect(h.service.signing("hl")?.id).toBe(request.request.requestId);
  });

  it("续签请求没签就过期 ⇒ 只销毁新 key，旧委托照常", async () => {
    const h = harness();
    const old = await activated(h);
    const { request } = await issued(h);
    h.tick(10 * 60_000);
    await h.service.sweep();
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("expired");
    expect(h.service.signing("hl")?.id).toBe(old.id);
  });
});

describe("User has pending agent removal ⇒ 退避重试、期间不发新请求", () => {
  it("顶替后旧地址还在注销：提交当场等它注销完再发，只发一次（不吃 nonce）", async () => {
    const h = harness();
    await activated(h);
    const renewal = await issued(h);
    h.gateway.removalReads = 3; // 续签收下后，被顶下来的旧地址要读 3 次才 missing
    await signAndSubmit(h, renewal.request.request);
    const { request } = await h.service.revoke({ venue: "hl" });
    const before = h.gateway.submitted.length;
    expect(await signAndSubmit(h, request!.request)).toMatchObject({
      ok: true,
      delegation: { status: "revoked" },
    });
    expect(h.gateway.submitted).toHaveLength(before + 1);
  });

  it("当场等不完：签名扣在 DO 不发、期间不发新请求；到点注销完了再发原样那份 ⇒ active", async () => {
    const h = harness();
    const old = await activated(h);
    // 别处刚顶替过：DO 盯着的旧地址还在注销
    h.repos.delegations.setRemovalWatch({
      network: "testnet",
      address: "0x00000000000000000000000000000000000000aa",
      since: Date.parse("2026-10-31T00:00:00.000Z"),
    });
    h.gateway.removing.set("0x00000000000000000000000000000000000000aa", 1_000);
    const { request } = await issued(h);
    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    const before = h.gateway.submitted.length;
    const result = await h.service.submit({
      requestId: request.request.requestId,
      master: FAKE_MASTER_ADDRESS,
      body,
    });
    expect(result).toMatchObject({ ok: true, delegation: { status: "submitted" } });
    expect(h.gateway.submitted).toHaveLength(before);
    // 续签在途：写单暂停；不发新请求
    expect(h.service.signing("hl")).toBeNull();
    expect(await h.service.issue({ venue: "hl", master: FAKE_MASTER_ADDRESS })).toEqual({
      ok: false,
      error: "request_in_flight",
    });
    const retryAt = h.repos.delegations.openRequest()?.submission?.retryAt;
    expect(h.armed.at(-1)).toBe(retryAt);

    h.gateway.finishRemovals();
    h.tick(retryAt! - h.service["deps"].now().getTime());
    await h.service.sweep();
    expect(h.gateway.submitted.slice(before)).toEqual([body]);
    expect(h.repos.delegations.get(request.request.requestId)?.status).toBe("active");
    expect(h.repos.delegations.get(old.id)?.endReason).toBe("rotated");
    expect(h.repos.delegations.openRequest()).toBeNull();
  });

  it("一直注销不完：按退避轮询，用尽 ⇒ 判被拒、销毁 key，一次都没白发", async () => {
    const h = harness();
    h.repos.delegations.setRemovalWatch({
      network: "testnet",
      address: "0x00000000000000000000000000000000000000aa",
      since: Date.parse("2026-10-31T00:00:00.000Z"),
    });
    h.gateway.removing.set("0x00000000000000000000000000000000000000aa", 1_000_000);
    const { request } = await issued(h);
    await signAndSubmit(h, request.request);
    for (let attempt = 1; attempt <= MAX_SUBMIT_RETRIES; attempt += 1) {
      expect(h.repos.delegations.openRequest()?.submission?.attempts).toBe(attempt);
      h.tick(submitRetryDelayMs(attempt));
      await h.service.sweep();
    }
    expect(h.gateway.submitted).toHaveLength(0);
    expect(h.repos.delegations.get(request.request.requestId)).toMatchObject({
      status: "expired",
      endReason: "submit_rejected",
    });
    expect(h.repos.delegations.getSealedKey(request.request.requestId)).toBeNull();
  });

  it("HL 仍回 pending（nonce 已被吃掉）：请求退回 requested 并挡到退避点；挡着时重签不打 HL、签发给同一份；到点重签 ⇒ active", async () => {
    const h = harness();
    const { request } = await issued(h);
    h.gateway.answers.push({ ok: false, reason: "pending_agent_removal" });
    const first = await signAndSubmit(h, request.request);
    const now = Date.parse("2026-10-31T00:00:00.000Z");
    expect(first).toMatchObject({
      ok: false,
      error: "pending_agent_removal",
      delegation: { status: "requested" },
      retryAt: now + submitRetryDelayMs(1),
    });
    expect(h.gateway.submitted).toHaveLength(1);
    // 不发新请求：再签发拿回同一份
    const again = await issued(h);
    expect(again.request).toEqual(request);
    // 退避中重签：不打 HL
    h.tick(1_000);
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
          nonce: request.request.issuedAt + 2_000,
        }),
      }),
    ).toMatchObject({ ok: false, error: "pending_agent_removal" });
    expect(h.gateway.submitted).toHaveLength(1);
    // 到点用新 nonce 重签 ⇒ 收下
    h.tick(submitRetryDelayMs(1));
    expect(
      await h.service.submit({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
          nonce: request.request.issuedAt + 3_000,
        }),
      }),
    ).toMatchObject({ ok: true, delegation: { status: "active" } });
  });
});

describe("revoke：销毁 key 即生效 + 手机签顶替到丢弃地址", () => {
  it("立即 revoking、key 销毁、停写；撤销请求 = 丢弃地址 + 短效名字；签好提交 ⇒ revoked", async () => {
    const h = harness();
    const active = await activated(h);
    const { request } = await h.service.revoke({ venue: "hl" });
    expect(h.repos.delegations.get(active.id)?.status).toBe("revoking");
    expect(h.repos.delegations.getSealedKey(active.id)).toBeNull();
    expect(h.service.signing("hl")).toBeNull();
    expect(h.service.activeNetwork("hl")).toBeNull();

    const now = Date.parse("2026-10-31T00:00:00.000Z");
    expect(request?.request).toMatchObject({
      kind: "revoke",
      master: FAKE_MASTER_ADDRESS,
      validUntil: now + 10 * 60_000,
      agentName: `sigla-bot valid_until ${now + 10 * 60_000}`,
      issuedAt: now,
      expiresAt: now + 5 * 60_000,
    });
    expect(request?.request.agentAddress).not.toBe(active.delegateAddress);
    expect(await recoverAttester(request!.request, request!.attestation)).toBe(request!.attester);
    // 撤销收口期间不发新请求
    expect(await h.service.issue({ venue: "hl", master: FAKE_MASTER_ADDRESS })).toEqual({
      ok: false,
      error: "request_in_flight",
    });

    expect(await signAndSubmit(h, request!.request)).toMatchObject({
      ok: true,
      delegation: { status: "revoked", endReason: "revoked" },
    });
    // 链上 sigla-bot 已顶替到丢弃地址
    expect([...h.gateway.agents.keys()]).toEqual([request!.request.agentAddress]);
    expect(h.repos.delegations.openRequest()).toBeNull();
  });

  it("撤销签名失败 / 取消（abandon）⇒ key 已销毁、实体落 revoked", async () => {
    const h = harness();
    const active = await activated(h);
    const { request } = await h.service.revoke({ venue: "hl" });
    expect(
      await h.service.abandon({
        requestId: request!.request.requestId,
        master: FAKE_MASTER_ADDRESS,
      }),
    ).toMatchObject({ ok: true, delegation: { status: "revoked", endReason: "revoked" } });
    expect(h.repos.delegations.getSealedKey(active.id)).toBeNull();
    expect(h.gateway.submitted).toHaveLength(1);
  });

  it("撤销请求过期没签 ⇒ revoked；HL 拒绝撤销 ⇒ 也 revoked（错误如实回给手机）", async () => {
    const expiredCase = harness();
    const a = await activated(expiredCase);
    await expiredCase.service.revoke({ venue: "hl" });
    expiredCase.tick(5 * 60_000);
    await expiredCase.service.sweep();
    expect(expiredCase.repos.delegations.get(a.id)?.status).toBe("revoked");

    const rejectedCase = harness();
    const b = await activated(rejectedCase);
    const { request } = await rejectedCase.service.revoke({ venue: "hl" });
    rejectedCase.gateway.answer = { ok: false, reason: "rejected" };
    expect(await signAndSubmit(rejectedCase, request!.request)).toMatchObject({
      ok: false,
      error: "rejected",
      delegation: { status: "revoked" },
    });
    expect(rejectedCase.repos.delegations.get(b.id)?.status).toBe("revoked");
  });

  it("撤销被 HL 回 pending（nonce 已没）：仍 revoking、挡到退避点；再点撤销给同一份请求，到点重签 ⇒ revoked", async () => {
    const h = harness();
    const active = await activated(h);
    const { request } = await h.service.revoke({ venue: "hl" });
    h.gateway.answers.push({ ok: false, reason: "pending_agent_removal" });
    expect(await signAndSubmit(h, request!.request)).toMatchObject({
      ok: false,
      error: "pending_agent_removal",
      delegation: { status: "revoking" },
    });
    expect(await h.service.revoke({ venue: "hl" })).toEqual({ request });
    h.tick(submitRetryDelayMs(1));
    expect(
      await h.service.submit({
        requestId: request!.request.requestId,
        master: FAKE_MASTER_ADDRESS,
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request!.request, {
          nonce: request!.request.issuedAt + 2_000,
        }),
      }),
    ).toMatchObject({ ok: true, delegation: { status: "revoked" } });
    expect(h.repos.delegations.get(active.id)?.status).toBe("revoked");
  });

  it("续签进行中撤销：新 key 作废、旧委托撤销；再点撤销原样给同一份撤销请求", async () => {
    const h = harness();
    const old = await activated(h);
    const renewal = await issued(h);
    const first = await h.service.revoke({ venue: "hl" });
    expect(h.repos.delegations.get(renewal.delegation.id)).toMatchObject({
      status: "expired",
      endReason: "request_expired",
    });
    expect(h.repos.delegations.get(old.id)?.status).toBe("revoking");
    expect(await h.service.revoke({ venue: "hl" })).toEqual(first);
  });

  it("续签已提交在途时撤销：两份都撤（在途那份直接 revoked），撤销请求挂在在用那份上", async () => {
    const h = harness();
    const old = await activated(h);
    const renewal = await issued(h);
    h.gateway.lagReads = 10;
    await signAndSubmit(h, renewal.request.request);
    const { request } = await h.service.revoke({ venue: "hl" });
    expect(h.repos.delegations.get(renewal.delegation.id)?.status).toBe("revoked");
    expect(h.repos.delegations.getSealedKey(renewal.delegation.id)).toBeNull();
    expect(h.repos.delegations.openRequest()?.delegationId).toBe(old.id);
    expect(request?.request.kind).toBe("revoke");
  });

  it("没有在用委托 ⇒ 不签发撤销请求；只有未签的激活请求 ⇒ 作废它", async () => {
    const h = harness();
    expect(await h.service.revoke({ venue: "hl" })).toEqual({ request: null });
    const { delegation } = await issued(h);
    expect(await h.service.revoke({ venue: "hl" })).toEqual({ request: null });
    expect(h.repos.delegations.get(delegation.id)?.status).toBe("expired");
  });
});

describe("abandon", () => {
  it("激活请求放弃 ⇒ 销毁新 key；提交在途的不能放弃；别人的 requestId ⇒ request_not_found", async () => {
    const h = harness();
    const { request } = await issued(h);
    expect(await h.service.abandon({ requestId: "nope", master: FAKE_MASTER_ADDRESS })).toEqual({
      ok: false,
      error: "request_not_found",
    });
    expect(
      await h.service.abandon({
        requestId: request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
      }),
    ).toMatchObject({ ok: true, delegation: { status: "expired" } });

    const again = await issued(h);
    h.gateway.answer = "throw";
    await signAndSubmit(h, again.request.request);
    expect(
      await h.service.abandon({
        requestId: again.request.request.requestId,
        master: FAKE_MASTER_ADDRESS,
      }),
    ).toEqual({ ok: false, error: "already_submitted" });
  });
});

describe("到期：前 7 天推一次续签提醒，到期静默停写", () => {
  it("到提醒点推一次（失败下次再推、成功不再推）；续签进行中不推", async () => {
    const h = harness();
    const active = await activated(h);
    h.tick(active.validUntil - Date.parse("2026-10-31T00:00:00.000Z") - 7 * 86_400_000 - 1);
    await h.service.sweep();
    expect(h.notices).toEqual([]);

    h.tick(1);
    h.failNotices(true);
    await h.service.sweep();
    expect(h.notices).toEqual([active.id]);
    h.failNotices(false);
    await h.service.sweep();
    await h.service.sweep();
    expect(h.notices).toEqual([active.id, active.id]);
    // 推过了 ⇒ 下一个到期点是有效期本身
    expect(h.armed.at(-1)).toBe(active.validUntil);

    const other = harness();
    const second = await activated(other);
    other.tick(second.validUntil - Date.parse("2026-10-31T00:00:00.000Z") - 7 * 86_400_000 - 1);
    await issued(other);
    other.tick(1);
    await other.service.sweep();
    expect(other.notices).toEqual([]);
  });
});

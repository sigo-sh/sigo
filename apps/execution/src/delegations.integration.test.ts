import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { AttestedAgentAuthorization, Delegation } from "@sigla/trade-execution/server";
import {
  FAKE_EXCHANGE_AGENT_LIMIT_MARK,
  FAKE_MASTER_PRIVATE_KEY,
  signAgentApprovalForTest,
} from "@sigla/trade-execution/testing";

import type { ExecutionOwner } from "./owner/ExecutionOwner";

// 委托授权端到端（SIGLA-1827 / 1829；SIG-88 随委托 key 从 apps/bot 搬来，断言不改）：真 Worker 路由 + 真所有者 DO + Secrets Store
// （miniflare）+ HL `/exchange` / `extraAgents` 替身（真 ecrecover，`@sigla/trade-execution/testing` 的 fakeHyperliquid）。

const ORIGIN = "https://execution.testnet.sigla.pro";
/** 钱包私钥已知的 mobile 会话（tests/fakeServer.js）。 */
const PHONE = { token: "f".repeat(43), userId: "ffffffff-ffff-4fff-8fff-ffffffffffff" };
/** 钱包 0xaaaa…（无私钥）的 mobile 会话：只签发、不签名。 */
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const WEB = { token: "c".repeat(43) };
/** 同一所有者的配对电脑（web）与手机会话（钱包私钥已知，独立于 PHONE）。 */
const PAIRED = {
  web: "9".repeat(43),
  phone: "8".repeat(43),
  userId: "99999999-9999-4999-8999-999999999999",
};
/** bot 的凭证 KEK 测试值（搬来前它与委托根同进程）：依然不得出现在任何出口。 */
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
/** 委托根的测试值（同 apps/bot 早先的 LOCAL_DELEGATION_KEK）。 */
const LOCAL_DELEGATION_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(43)))}`;
/** 公开的 Hardhat 测试账户 #4（同 scripts/dev.mjs 的本地值）。 */
const LOCAL_ATTESTATION_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";
const LOCAL_ATTESTER = "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65";

function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub(userId: string) {
  return env.EXECUTION_OWNER.getByName(userId) as unknown as DurableObjectStub<ExecutionOwner>;
}

interface SecretsAdmin {
  create(value: string): Promise<string>;
}

async function seedSecret(binding: unknown, value: string) {
  const admin = await (binding as Record<string, () => Promise<SecretsAdmin>>)[
    "SecretsStoreSecret::admin_api"
  ]!();
  await admin.create(value);
}

beforeAll(async () => {
  await seedSecret(env.DELEGATION_KEK, LOCAL_DELEGATION_KEK);
  await seedSecret(env.DELEGATION_ATTESTATION_KEY, LOCAL_ATTESTATION_KEY);
});

describe("委托授权签发 / 提交", () => {
  it("web 会话只能发起（签发 / 撤销），提交 / 放弃 → 403 PHONE_REQUIRED；查看三端都行", async () => {
    const view = await call("/delegations", { token: WEB.token });
    expect(view.status).toBe(200);
    expect(await view.json()).toEqual({ delegations: [], pendingRequest: null });
    const issue = await call("/delegations/hl/requests", { method: "POST", token: WEB.token });
    expect(issue.status).toBe(201);
    const { request } = await issue.json<{ request: AttestedAgentAuthorization }>();
    for (const path of ["submit", "abandon"]) {
      const denied = await call(`/delegations/requests/${request.request.requestId}/${path}`, {
        method: "POST",
        token: WEB.token,
        body: {},
      });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "PHONE_REQUIRED" });
    }
  });

  it("手机：签发 → 测试钱包签 approveAgent → 提交 → active；响应与日志不含 key 材料", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    const issued = await call("/delegations/hl/requests", { method: "POST", token: PHONE.token });
    expect(issued.status).toBe(201);
    const issuedText = await issued.text();
    const { request, delegation } = JSON.parse(issuedText) as {
      request: AttestedAgentAuthorization;
      delegation: Delegation;
    };
    expect(request.attester).toBe(LOCAL_ATTESTER);
    expect(request.request).toMatchObject({
      venue: "hl",
      network: "testnet",
      master: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      kind: "activate",
      agentAddress: delegation.delegateAddress,
    });
    expect(request.request.expiresAt - request.request.issuedAt).toBe(10 * 60_000);
    expect(request.request.validUntil - request.request.issuedAt).toBe(90 * 86_400_000);
    expect(Object.keys(delegation).sort()).toEqual(
      [
        "activatedAt",
        "createdAt",
        "lastSubmitFailure",
        "delegateAddress",
        "endReason",
        "id",
        "network",
        "principal",
        "scope",
        "status",
        "updatedAt",
        "validUntil",
        "venue",
      ].sort(),
    );

    // 断点续签：同一份请求原样再给；GET 也能取回。
    const again = await call("/delegations/hl/requests", { method: "POST", token: PHONE.token });
    expect((await again.json<{ request: AttestedAgentAuthorization }>()).request).toEqual(request);
    expect(
      (
        await (
          await call("/delegations", { token: PHONE.token })
        ).json<{ pendingRequest: unknown }>()
      ).pendingRequest,
    ).toEqual(request);

    const body = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: PHONE.token,
      body,
    });
    expect(submitted.status).toBe(200);
    const submittedText = await submitted.text();
    expect(JSON.parse(submittedText)).toMatchObject({
      delegation: { id: request.request.requestId, status: "active" },
    });

    const view = await (
      await call("/delegations", { token: PHONE.token })
    ).json<{
      delegations: Delegation[];
      pendingRequest: unknown;
    }>();
    expect(view.pendingRequest).toBeNull();
    expect(view.delegations.map((item) => item.status)).toEqual(["active"]);

    // 已有在用委托再签发 = 续签（换新地址）
    const renewal = await call("/delegations/hl/requests", { method: "POST", token: PHONE.token });
    expect(renewal.status).toBe(201);
    const renewalBody = await renewal.json<{ request: AttestedAgentAuthorization }>();
    expect(renewalBody.request.request.kind).toBe("rotate");
    expect(renewalBody.request.request.agentAddress).not.toBe(request.request.agentAddress);

    // 🔒 运营日志只有事件名 / user_id / 结局码；任何出口都没有 attestation 私钥与 KEK。
    expect(logs.filter((line) => line.includes("delegation_"))).toEqual([
      JSON.stringify({ event: "delegation_issue", user_id: PHONE.userId, outcome: "ok" }),
      JSON.stringify({ event: "delegation_issue", user_id: PHONE.userId, outcome: "ok" }),
      JSON.stringify({ event: "delegation_submit", user_id: PHONE.userId, outcome: "active" }),
      JSON.stringify({ event: "delegation_issue", user_id: PHONE.userId, outcome: "ok" }),
    ]);
    const surfaced = [issuedText, submittedText, ...logs].join("\n").toLowerCase();
    expect(surfaced).not.toContain(LOCAL_ATTESTATION_KEY.slice(2));
    expect(surfaced).not.toContain(LOCAL_KEK.split(":")[1]!.toLowerCase());
    // 委托 KEK 的根是 DELEGATION_KEK（SIG-82）：它的原文同样不得出现在任何出口。
    expect(surfaced).not.toContain(LOCAL_DELEGATION_KEK.split(":")[1]!.toLowerCase());
    for (const line of logs)
      expect(line.toLowerCase()).not.toContain(request.request.master.slice(2));

    // 存储里只有密文；DEK 单行存在。
    const stored = await runInDurableObject(ownerStub(PHONE.userId), (_i, state) => ({
      dek: state.storage.sql.exec("SELECT COUNT(*) AS n FROM te_delegation_dek").one()["n"],
      keyBytes: (
        state.storage.sql
          .exec(
            "SELECT key_ciphertext FROM te_delegations WHERE delegation_id = ?",
            request.request.requestId,
          )
          .one()["key_ciphertext"] as ArrayBuffer
      ).byteLength,
    }));
    expect(stored).toEqual({ dek: 1, keyBytes: 32 + 16 });
  });

  it("签名者不是 master → 422 SIGNER_MISMATCH，状态不动；请求过期未签 → 巡检销毁 key", async () => {
    const issued = await call("/delegations/hl/requests", { method: "POST", token: ALICE.token });
    const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
    // 0xaaaa… 没有私钥：任何签名都恢复不出它。
    const forged = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request);
    const rejected = await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: ALICE.token,
      body: forged,
    });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({
      error: "SIGNER_MISMATCH",
      delegation: { status: "requested" },
    });

    // 拨到期：把请求的过期时刻改到过去（等同 10 min 后），GET 先巡检。
    await runInDurableObject(ownerStub(ALICE.userId), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE te_delegations SET request_expires_at = ? WHERE delegation_id = ?",
        Date.now() - 1,
        request.request.requestId,
      );
    });
    const view = await (
      await call("/delegations", { token: ALICE.token })
    ).json<{
      delegations: Delegation[];
      pendingRequest: unknown;
    }>();
    expect(view.pendingRequest).toBeNull();
    expect(view.delegations[0]).toMatchObject({ status: "expired", endReason: "request_expired" });
    const key = await runInDurableObject(ownerStub(ALICE.userId), (_i, state) =>
      state.storage.sql
        .exec(
          "SELECT key_ciphertext, key_nonce, request_json FROM te_delegations WHERE delegation_id = ?",
          request.request.requestId,
        )
        .one(),
    );
    expect(key).toEqual({ key_ciphertext: null, key_nonce: null, request_json: null });

    const late = await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: ALICE.token,
      body: forged,
    });
    expect(late.status).toBe(404);
  });
});

describe("续签 / 撤销（SIGLA-1829）", () => {
  /** 0x7099… 的另一个 mobile 会话不存在；同一 PHONE 所有者里接着上一组的状态走（续签请求待签）。 */
  it("续签：签好提交 ⇒ 新委托 active、旧委托 expired(rotated)；撤销：key 当场销毁 + 撤销请求签好提交 ⇒ revoked", async () => {
    // 收掉上一组留下的续签请求，从干净的「一份 active」起步
    const before = await (
      await call("/delegations", { token: PHONE.token })
    ).json<{ delegations: Delegation[]; pendingRequest: AttestedAgentAuthorization | null }>();
    const old = before.delegations.find((item) => item.status === "active")!;
    const renewal = before.pendingRequest!;
    expect(renewal.request.kind).toBe("rotate");

    const rotated = await call(`/delegations/requests/${renewal.request.requestId}/submit`, {
      method: "POST",
      token: PHONE.token,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, renewal.request),
    });
    expect(rotated.status).toBe(200);
    expect(await rotated.json()).toMatchObject({ delegation: { status: "active" } });
    const afterRotate = await (
      await call("/delegations", { token: PHONE.token })
    ).json<{ delegations: Delegation[] }>();
    expect(afterRotate.delegations.find((item) => item.id === old.id)).toMatchObject({
      status: "expired",
      endReason: "rotated",
    });

    const revoked = await call("/delegations/hl/revoke", { method: "POST", token: PHONE.token });
    expect(revoked.status).toBe(200);
    const { request } = await revoked.json<{ request: AttestedAgentAuthorization }>();
    expect(request.request).toMatchObject({ kind: "revoke" });
    expect(request.request.validUntil - request.request.issuedAt).toBe(10 * 60_000);
    // 生效点：key 已销毁
    const keys = await runInDurableObject(ownerStub(PHONE.userId), (_i, state) =>
      state.storage.sql
        .exec("SELECT COUNT(*) AS n FROM te_delegations WHERE key_ciphertext IS NOT NULL")
        .one(),
    );
    expect(keys).toEqual({ n: 0 });

    const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: PHONE.token,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
    });
    expect(submitted.status).toBe(200);
    expect(await submitted.json()).toMatchObject({
      delegation: { status: "revoked", endReason: "revoked" },
    });
  });

  it("撤销签名取消 ⇒ abandon ⇒ revoked；再 abandon ⇒ 404", async () => {
    const issued = await call("/delegations/hl/requests", { method: "POST", token: PHONE.token });
    const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
    await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: PHONE.token,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
    });
    const revoke = await (
      await call("/delegations/hl/revoke", { method: "POST", token: PHONE.token })
    ).json<{ request: AttestedAgentAuthorization }>();
    const abandoned = await call(
      `/delegations/requests/${revoke.request.request.requestId}/abandon`,
      { method: "POST", token: PHONE.token },
    );
    expect(abandoned.status).toBe(200);
    expect(await abandoned.json()).toMatchObject({ delegation: { status: "revoked" } });
    const again = await call(`/delegations/requests/${revoke.request.request.requestId}/abandon`, {
      method: "POST",
      token: PHONE.token,
    });
    expect(again.status).toBe(404);
  });
});

describe("Web / 桌面发起、手机签（SIGLA-1830）", () => {
  it("Web 发起 → 手机签同一份请求并交回 → Web 视图 active；Web 停用 ⇒ key 当场销毁（SIGLA-1830）", async () => {
    const issued = await call("/delegations/hl/requests", {
      method: "POST",
      token: PAIRED.web,
    });
    expect(issued.status).toBe(201);
    const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
    // 手机经待签请求拿到的就是这份原文（断点续签视图里也是它）
    const phoneView = await (
      await call("/delegations", { token: PAIRED.phone })
    ).json<{ pendingRequest: AttestedAgentAuthorization | null }>();
    expect(phoneView.pendingRequest?.request.requestId).toBe(request.request.requestId);
    const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
      method: "POST",
      token: PAIRED.phone,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request),
    });
    expect(submitted.status).toBe(200);
    const webView = await (
      await call("/delegations", { token: PAIRED.web })
    ).json<{ delegations: Delegation[] }>();
    expect(webView.delegations.filter((item) => item.status === "active")).toHaveLength(1);

    const revoked = await call("/delegations/hl/revoke", {
      method: "POST",
      token: PAIRED.web,
    });
    expect(revoked.status).toBe(200);
    const revoke = await revoked.json<{ request: AttestedAgentAuthorization }>();
    expect(revoke.request.request.kind).toBe("revoke");
    const keys = await runInDurableObject(ownerStub(PAIRED.userId), (_i, state) =>
      state.storage.sql
        .exec("SELECT COUNT(*) AS n FROM te_delegations WHERE key_ciphertext IS NOT NULL")
        .one(),
    );
    expect(keys).toEqual({ n: 0 });
    const closed = await call(`/delegations/requests/${revoke.request.request.requestId}/submit`, {
      method: "POST",
      token: PAIRED.phone,
      body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, revoke.request.request),
    });
    expect(closed.status).toBe(200);
    expect(await closed.json()).toMatchObject({ delegation: { status: "revoked" } });
  });
});

/** 落在请求窗口里、且模 10000 等于（或不等于）替身名额满标记的 nonce。窗口是 10 分钟，一定找得到。 */
function nonceInWindow(issuedAt: number, expiresAt: number, limit: boolean): number {
  for (let nonce = issuedAt + 1; nonce <= expiresAt; nonce += 1) {
    if ((nonce % 10_000 === FAKE_EXCHANGE_AGENT_LIMIT_MARK) === limit) return nonce;
  }
  throw new Error("request window has no nonce for the fake exchange mark");
}

describe("提交失败透传（SIGLA-1861）", () => {
  it("替身回名额满：GET /delegations 带 agent_limit_reached，响应与视图都不含 HL 原文；再次签发清空，重签成功后也不再带", async () => {
    const logs: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    try {
      const issued = await call("/delegations/hl/requests", {
        method: "POST",
        token: PAIRED.web,
      });
      expect(issued.status).toBe(201);
      const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
      const limited = await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
        nonce: nonceInWindow(request.request.issuedAt, request.request.expiresAt, true),
      });
      const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
        method: "POST",
        token: PAIRED.phone,
        body: limited,
      });
      expect(submitted.status).toBe(422);
      const submittedText = await submitted.text();
      expect(submittedText).not.toContain("Too many extra agents");
      expect(submittedText).not.toContain("0xabcDEF");
      expect(JSON.parse(submittedText)).toMatchObject({
        error: "AGENT_LIMIT_REACHED",
        delegation: {
          status: "requested",
          lastSubmitFailure: { reason: "agent_limit_reached" },
        },
      });
      const view = await (
        await call("/delegations", { token: PAIRED.web })
      ).json<{ delegations: Delegation[] }>();
      const row = view.delegations.find((item) => item.id === request.request.requestId);
      expect(row?.status).toBe("requested");
      expect(row?.lastSubmitFailure?.reason).toBe("agent_limit_reached");
      expect(JSON.stringify(view)).not.toContain("Too many extra agents");

      const logged = logs.find((line) => line.includes("delegation_submit"));
      expect(logged).toContain("agent_limit_reached");
      expect(logged).toContain("Too many extra agents");
      expect(logged).toContain("0x…");
      expect(logged).not.toContain("0xabcDEF");

      const again = await call("/delegations/hl/requests", {
        method: "POST",
        token: PAIRED.web,
      });
      expect(again.status).toBe(201);
      const reissued = await again.json<{
        request: AttestedAgentAuthorization;
        delegation: Delegation;
      }>();
      expect(reissued.delegation.id).toBe(request.request.requestId);
      expect(reissued.delegation.lastSubmitFailure).toBeNull();
      expect(reissued.request.request.requestId).toBe(request.request.requestId);

      const accepted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
        method: "POST",
        token: PAIRED.phone,
        body: await signAgentApprovalForTest(FAKE_MASTER_PRIVATE_KEY, request.request, {
          nonce: nonceInWindow(request.request.issuedAt, request.request.expiresAt, false),
        }),
      });
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({
        delegation: { status: "active", lastSubmitFailure: null },
      });
    } finally {
      warn.mockRestore();
    }
  });
});

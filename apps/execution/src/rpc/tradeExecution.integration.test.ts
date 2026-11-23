// 写意图端口 + 交易审批结算权威（ADR-0320 §2 / §5，SIG-88）：bot 经命名入口 `TradeExecutionRpc` 提交写意图（只带收紧类 claims），
// 执行环境自己读委托 / 档位 / kill switch 过闸；每笔确认的卡由客户端会话直连执行环境答（实时复验会话），结算后经事务 outbox 投
// `approval.changed`。真所有者 DO + 真委托授权（手机会话真签 approveAgent）+ 写管线，HL 落到 fakeHyperliquid 替身。
import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { ApprovalChangedEvent } from "@sigla/approval-protocol";
import { NO_TRACE } from "@sigla/observability/testing";
import type {
  AgentWriteRequest,
  AttestedAgentAuthorization,
  ExecutionApprovalProjection,
  TradingPolicyView,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import type { Env } from "../bindings";
import type { ExecutionOwner } from "../owner/ExecutionOwner";
import { TradeExecutionRpc } from "./TradeExecutionRpc";

const ORIGIN = "https://execution.testnet.sigla.pro";
/** 本文件专用所有者（tests/fakeServer.js，钱包 = anvil #6）：手机会话 + 同一所有者的 web 会话。 */
const PHONE = { token: "t".repeat(43), userId: "61616161-6161-4616-8616-616161616161" };
const WEB = { token: "u".repeat(43) };
const MASTER = "0x976ea74026e726554db657fa54763abd0c3a0aa9";
const MASTER_PRIVATE_KEY = "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e";
const ATTESTATION_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";
const LOCAL_DELEGATION_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(43)))}`;
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${init.token ?? PHONE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function rpc() {
  return new TradeExecutionRpc(createExecutionContext(), env as unknown as Env);
}

function ownerStub() {
  return env.EXECUTION_OWNER.getByName(
    PHONE.userId,
  ) as unknown as DurableObjectStub<ExecutionOwner>;
}

let callSeq = 0;
/** bot 写 tool 的一次调用：聊天来源、预设模型、无污染（收紧类事实全为「不收紧」）。 */
function placeOrder(): AgentWriteRequest {
  callSeq += 1;
  return {
    venue: "hl",
    action: "hl__place_order",
    input: ORDER,
    account: MASTER,
    origin: {
      type: "user",
      entry: "app",
      botId: "bot-1",
      runId: `run-${callSeq}`,
      toolCallId: `call-${callSeq}`,
      claims: {
        modelOrigin: "preset",
        taintSources: [],
        skillsInContext: [],
        customEndpointContext: false,
        toolCalls: [],
      },
    },
  };
}

async function mode(next: "auto" | "per_trade"): Promise<void> {
  const { policy } = await (await call("/trading-policy")).json<TradingPolicyView>();
  const saved = await call("/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode: next } },
  });
  expect(saved.status).toBe(200);
}

/** Queue 消费者替身收到的 `approval.changed`（本所有者、某张卡）。 */
async function changedEvents(approvalId: string): Promise<ApprovalChangedEvent[]> {
  const server = env.SERVER as unknown as { executionEvents(): Promise<unknown[]> };
  return (await server.executionEvents())
    .filter(
      (event): event is { type: "approval.changed"; event: ApprovalChangedEvent } =>
        (event as { type?: string }).type === "approval.changed",
    )
    .map((event) => event.event)
    .filter((event) => event.ref.id === approvalId);
}

async function eventuallyChanged(
  approvalId: string,
  status: string,
): Promise<ApprovalChangedEvent> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await changedEvents(approvalId)).find((event) => event.status === status);
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`approval.changed ${status} did not arrive`);
}

beforeAll(async () => {
  for (const [binding, value] of [
    [env.DELEGATION_KEK, LOCAL_DELEGATION_KEK],
    [env.DELEGATION_ATTESTATION_KEY, ATTESTATION_KEY],
  ] as const) {
    const secrets = binding as unknown as Record<
      string,
      () => Promise<{ create(value: string): Promise<string> }>
    >;
    const admin = await secrets["SecretsStoreSecret::admin_api"]!();
    await admin.create(value).catch(() => undefined);
  }
  const issued = await call("/delegations/hl/requests", { method: "POST" });
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
    method: "POST",
    body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
  });
  expect(submitted.status).toBe(200);
});

describe("写意图端口（ADR-0320 §2 D3）", () => {
  it("闸内自动档：request → executed_within_policy，当场执行；投出 approval.changed executed", async () => {
    await mode("auto");
    const outcome = await rpc().request(PHONE.userId, placeOrder(), NO_TRACE);
    expect(outcome.status).toBe("executed_within_policy");
    if (outcome.status !== "executed_within_policy") return;
    expect(outcome.output).toMatchObject({ approvalStatus: "executed", result: { ok: true } });
    const event = await eventuallyChanged(outcome.output.approvalId, "executed");
    expect(event).toMatchObject({
      ownerId: PHONE.userId,
      ref: { authority: "execution", id: outcome.output.approvalId },
      decidedBy: "policy",
    });
  });

  it("在场 skill 随审批落库；intent_created 审计只记 id + 版本 + 信任（ADR-0307 §6.3，SIG-88 从 bot 的 skillsInContext 集成测搬来）", async () => {
    await mode("per_trade");
    const write = placeOrder();
    const skill = {
      skillId: "skill-1",
      version: 1,
      trust: "trusted",
      origin: "owner_edit",
    } as const;
    if (write.origin.type !== "user") throw new Error("expected a user origin");
    const origin = {
      ...write.origin,
      claims: { ...write.origin.claims, skillsInContext: [skill] },
    };
    const outcome = await rpc().request(PHONE.userId, { ...write, origin }, NO_TRACE);
    if (outcome.status !== "awaiting_approval") throw new Error(outcome.status);
    expect(outcome.output.skillsInContext).toEqual([skill]);
    const audit = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ detail_json: string }>(
          "SELECT detail_json FROM te_audit_events WHERE approval_id = ? AND stage = 'intent_created'",
          outcome.output.approvalId,
        )
        .one(),
    );
    expect((JSON.parse(audit.detail_json) as Record<string, unknown>)["skillsInContext"]).toEqual([
      { skillId: "skill-1", version: 1, trust: "trusted" },
    ]);
  });

  it("入参形状对不上 → not_sent invalid_request，不抛；所有者 id 不是 UUID 直接拒", async () => {
    expect(
      await rpc().request(
        PHONE.userId,
        { ...placeOrder(), account: "nope" } as AgentWriteRequest,
        NO_TRACE,
      ),
    ).toMatchObject({ status: "not_sent", output: { error: "invalid_request" } });
    await expect(rpc().request("not-a-user", placeOrder(), NO_TRACE)).rejects.toThrow(
      "invalid owner id",
    );
  });
});

describe("交易审批结算（ADR-0320 §5 D2）", () => {
  it("每笔确认：awaiting_approval → 会话复验失败 401 不结算 → web 批准 403 → 手机批准执行 → 投出 approval.changed", async () => {
    await mode("per_trade");
    const outcome = await rpc().request(PHONE.userId, placeOrder(), NO_TRACE);
    expect(outcome.status).toBe("awaiting_approval");
    if (outcome.status !== "awaiting_approval") return;
    const { approvalId } = outcome.output;
    expect(outcome.output.reasonCodes).toContain("per_trade_confirmation");

    // 会话复验失败（撤销 / 登出）：401，卡不动
    const revoked = "x".repeat(43);
    const unauthorized = await call(`/approvals/${approvalId}/answer`, {
      method: "POST",
      token: revoked,
      body: { approved: true },
    });
    expect(unauthorized.status).toBe(401);
    // web 批准资金写：403 PHONE_REQUIRED，卡不动
    const web = await call(`/approvals/${approvalId}/answer`, {
      method: "POST",
      token: WEB.token,
      body: { approved: true },
    });
    expect(web.status).toBe(403);
    expect(await web.json()).toEqual({ error: "PHONE_REQUIRED" });
    const [pending] = await rpc().approvals(PHONE.userId, [approvalId], NO_TRACE);
    expect(pending).toMatchObject({ status: "pending", version: 0 });

    const answered = await call(`/approvals/${approvalId}/answer`, {
      method: "POST",
      body: { approved: true },
    });
    expect(answered.status).toBe(200);
    const { approval } = await answered.json<{ approval: ExecutionApprovalProjection }>();
    expect(approval).toMatchObject({
      ref: { authority: "execution", id: approvalId },
      status: "executed",
      decidedBy: "mobile",
      result: { ok: true },
    });
    const event = await eventuallyChanged(approvalId, "executed");
    expect(event.version).toBe(approval.version);
    // 再答 → 409（已结算）
    const again = await call(`/approvals/${approvalId}/answer`, {
      method: "POST",
      body: { approved: true },
    });
    expect(again.status).toBe(409);
  });

  it("驱逐打断：卡在 approved、账本停在 submitted ⇒ 节拍按 cloid 回读收口成 executed，不重发", async () => {
    await mode("auto");
    const outcome = await rpc().request(PHONE.userId, placeOrder(), NO_TRACE);
    if (outcome.status !== "executed_within_policy") throw new Error(outcome.status);
    const { approvalId } = outcome.output;
    // 模拟执行到一半被驱逐：审批退回 approved（到点）、账本退回 submitted（单已发出，结果没读回）
    const orders = await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE te_approvals SET status = 'approved', resolved_at = NULL, result_json = NULL, deadline = ? WHERE approval_id = ?",
        Date.now() - 1_000,
        approvalId,
      );
      state.storage.sql.exec(
        "UPDATE te_venue_executions SET status = 'submitted', outcome_json = NULL WHERE approval_id = ?",
        approvalId,
      );
      return state.storage.sql
        .exec<{ n: number }>("SELECT COUNT(*) AS n FROM te_venue_executions")
        .one().n;
    });
    await runDurableObjectAlarm(ownerStub());
    const [recovered] = await rpc().approvals(PHONE.userId, [approvalId], NO_TRACE);
    expect(recovered).toMatchObject({ status: "executed", result: { ok: true } });
    // 不重发：账本行数不变
    expect(
      await runInDurableObject(
        ownerStub(),
        (_i, state) =>
          state.storage.sql
            .exec<{ n: number }>("SELECT COUNT(*) AS n FROM te_venue_executions")
            .one().n,
      ),
    ).toBe(orders);
  });
});

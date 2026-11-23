import { describe, expect, it } from "vitest";

import { venueWriteApprovalKindSpec } from "@sigla/trade-execution/server";

import { PERSISTENT_CHANGE_APPROVAL_TTL_MS, type Approval } from "../../domain/entities/approval";
import { persistentChangeApprovalKindSpec } from "../../domain/entities/approvalKindSpecs";
import { seedBot, setup } from "../../infrastructure/sqlite/__fixtures__/ownerDbHarness";
import { ApprovalService, type ApprovalExecutor } from "./ApprovalService";

// 主缝：真 schema + 真仓储，deadline schedule 与执行表换成内存替身、时钟可拨。

function harness(executor?: ApprovalExecutor, editable = true) {
  const db = setup("2026-10-31T00:00:00.000Z");
  const bot = seedBot(db.repos);
  const armed: { approvalId: string; at: number }[] = [];
  const resolved: Approval[] = [];
  const executed: Approval[] = [];
  let lastMessage: string | null = "m1";
  const service = new ApprovalService({
    repository: db.repos.approvals,
    deadlines: {
      arm: async (approvalId, at) => {
        armed.push({ approvalId, at });
      },
    },
    executors: {
      save_profile_entry:
        executor ??
        (async (approval) => {
          executed.push(approval);
          return { ok: true, result: { ok: true, message: "saved" } };
        }),
    },
    specs: {
      persistent_change: persistentChangeApprovalKindSpec(
        editable ? { save_profile_entry: { editable: true } } : {},
      ),
    },
    lastMessageId: async () => lastMessage,
    onResolved: (approval) => resolved.push(approval),
    now: db.now,
  });
  const request = (body: string, toolCallId: string, tainted = false) =>
    service.request({
      botId: bot.botId,
      kind: "persistent_change",
      action: "save_profile_entry",
      intent: { body },
      sourceRunId: null,
      sourceToolCallId: toolCallId,
      taintSources: tainted ? [{ kind: "web" as const, ref: "example.com" }] : [],
    });
  return {
    ...db,
    bot,
    service,
    armed,
    resolved,
    executed,
    request,
    setLastMessage: (id: string | null) => {
      lastMessage = id;
    },
  };
}

describe("ApprovalService.request", () => {
  it("建一张 pending：intentHash、24 h deadline 挂 schedule、理由码（读过 untrusted 加 tainted_context）", async () => {
    const h = harness();
    const { approval, duplicate } = await h.request("Likes BTC", "call_1", true);
    expect(duplicate).toBe(false);
    expect(approval).toMatchObject({
      status: "pending",
      kind: "persistent_change",
      intent: { body: "Likes BTC" },
      reasonCodes: ["persistent_change", "tainted_context"],
      deadline: Date.parse("2026-10-31T00:00:00.000Z") + PERSISTENT_CHANGE_APPROVAL_TTL_MS,
    });
    expect(approval.intentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(h.armed).toEqual([{ approvalId: approval.id, at: approval.deadline }]);
  });

  it("同一意图：复用待确认的那张（duplicate）；参数一变即新 intentHash、新审批", async () => {
    const h = harness();
    const first = await h.request("Likes BTC", "call_1");
    const again = await h.request("Likes BTC", "call_2");
    expect(again).toEqual({ approval: first.approval, duplicate: true });
    const changed = await h.request("Likes ETH", "call_3");
    expect(changed.duplicate).toBe(false);
    expect(changed.approval.id).not.toBe(first.approval.id);
    expect(changed.approval.intentHash).not.toBe(first.approval.intentHash);
  });

  it("同一意图的旧卡已到点（schedule 还没跑）：先收成 expired，再建新的", async () => {
    const h = harness();
    const first = await h.request("Likes BTC", "call_1");
    h.advance(PERSISTENT_CHANGE_APPROVAL_TTL_MS);
    const second = await h.request("Likes BTC", "call_2");
    expect(second.duplicate).toBe(false);
    expect(h.repos.approvals.get(first.approval.id)?.status).toBe("expired");
  });
});

describe("ApprovalService.answer", () => {
  it("批准：执行那份已存的意图 → executed，结果与回执锚点落库、推送；重复点按 not_pending", async () => {
    const h = harness();
    const { approval } = await h.request("Likes BTC", "call_1");
    h.setLastMessage("m9");
    const answered = await h.service.answer(h.bot.botId, approval.id, true, "web");
    expect(answered).toMatchObject({
      ok: true,
      approval: {
        status: "executed",
        result: { ok: true, message: "saved" },
        decidedBy: "web",
        receiptAfterMessageId: "m9",
      },
    });
    expect(h.executed.map((a) => a.intent)).toEqual([{ body: "Likes BTC" }]);
    expect(h.resolved.map((a) => a.status)).toEqual(["executed"]);
    expect(await h.service.answer(h.bot.botId, approval.id, true, "web")).toEqual({
      ok: false,
      error: "not_pending",
    });
    expect(h.executed).toHaveLength(1);
  });

  it("带修改批准（SIGLA-1841）：存档意图换成改后的，执行表拿到修改载荷；之后再点 not_pending", async () => {
    const seen: unknown[] = [];
    const h = harness(async (approval, edit) => {
      seen.push(edit);
      return { ok: true, result: { ok: true, message: "saved" } };
    });
    const { approval } = await h.request("Likes BTC", "call_1");
    const answered = await h.service.answer(h.bot.botId, approval.id, true, "web", {
      intent: { body: "Likes ETH" },
      payload: { body: "Likes ETH" },
    });
    expect(answered).toMatchObject({
      ok: true,
      approval: { status: "executed", intent: { body: "Likes ETH" } },
    });
    expect(seen).toEqual([{ body: "Likes ETH" }]);
    expect(await h.service.answer(h.bot.botId, approval.id, true, "web")).toEqual({
      ok: false,
      error: "not_pending",
    });
    expect(seen).toHaveLength(1);
  });

  it("动作不在可编辑名单：带修改批准不执行、卡仍 pending（之后可正常批准）", async () => {
    const h = harness(undefined, false);
    const { approval } = await h.request("Likes BTC", "call_1");
    expect(
      await h.service.answer(h.bot.botId, approval.id, true, "web", { intent: {}, payload: {} }),
    ).toEqual({ ok: false, error: "not_pending" });
    expect(h.executed).toHaveLength(0);
    expect(await h.service.answer(h.bot.botId, approval.id, true, "web")).toMatchObject({
      ok: true,
    });
  });

  it("执行业务失败 / 抛错 → failed（结果带原因），不重试", async () => {
    const rejected = harness(async () => ({
      ok: false,
      result: { ok: false, error: "profile_full" },
    }));
    const a = await rejected.request("x", "call_1");
    expect(
      await rejected.service.answer(rejected.bot.botId, a.approval.id, true, "mobile"),
    ).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { error: "profile_full" } },
    });
    const thrown = harness(async () => {
      throw new Error("boom");
    });
    const b = await thrown.request("x", "call_1");
    expect(
      await thrown.service.answer(thrown.bot.botId, b.approval.id, true, "mobile"),
    ).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "internal" } },
    });
  });

  it("拒绝：denied、永不执行；别的 bot / 不存在 → not_found", async () => {
    const h = harness();
    const { approval } = await h.request("Likes BTC", "call_1");
    expect(await h.service.answer("other-bot", approval.id, true, "mobile")).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await h.service.answer(h.bot.botId, approval.id, false, "mobile")).toMatchObject({
      ok: true,
      approval: { status: "denied", result: null, decidedBy: "mobile" },
    });
    expect(await h.service.answer(h.bot.botId, approval.id, true, "mobile")).toEqual({
      ok: false,
      error: "not_pending",
    });
    expect(h.executed).toEqual([]);
  });

  it("过了 deadline 再批准：不执行、顺手收成 expired", async () => {
    const h = harness();
    const { approval } = await h.request("Likes BTC", "call_1");
    h.advance(PERSISTENT_CHANGE_APPROVAL_TTL_MS);
    expect(await h.service.answer(h.bot.botId, approval.id, true, "mobile")).toEqual({
      ok: false,
      error: "not_pending",
    });
    expect(h.executed).toEqual([]);
    expect(h.repos.approvals.get(approval.id)?.status).toBe("expired");
  });
});

describe("ApprovalService.expire", () => {
  it("没到点不动；到点 pending → expired（回执锚点 = 当时末条消息），之后批准不执行", async () => {
    const h = harness();
    const { approval } = await h.request("Likes BTC", "call_1");
    expect(await h.service.expire(approval.id)).toBe(false);
    h.advance(PERSISTENT_CHANGE_APPROVAL_TTL_MS);
    h.setLastMessage("m5");
    expect(await h.service.expire(approval.id)).toBe(true);
    expect(h.repos.approvals.get(approval.id)).toMatchObject({
      status: "expired",
      receiptAfterMessageId: "m5",
    });
    expect(await h.service.expire(approval.id)).toBe(false);
    expect(h.resolved.map((a) => a.status)).toEqual(["expired"]);
    expect(h.executed).toEqual([]);
  });

  it("卡在执行中（approved，驱逐打断）到点 → failed interrupted，不重跑", async () => {
    const h = harness();
    const { approval } = await h.request("Likes BTC", "call_1");
    h.repos.approvals.transition(approval.id, "pending", { status: "approved", decidedBy: "web" });
    h.advance(PERSISTENT_CHANGE_APPROVAL_TTL_MS);
    expect(await h.service.expire(approval.id)).toBe(true);
    expect(h.repos.approvals.get(approval.id)).toMatchObject({
      status: "failed",
      result: { ok: false, error: "interrupted" },
    });
    expect(h.executed).toEqual([]);
  });
});

describe("ApprovalService：批准在 deadline 前、执行跨过 deadline", () => {
  it("执行中途 schedule 到点不抢结论：执行完照常 executed", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = harness(async () => {
      await gate;
      return { ok: true, result: { ok: true } };
    });
    const { approval } = await h.request("Likes BTC", "call_1");
    const answering = h.service.answer(h.bot.botId, approval.id, true, "web");
    await Promise.resolve();
    h.advance(PERSISTENT_CHANGE_APPROVAL_TTL_MS);
    expect(await h.service.expire(approval.id)).toBe(false);
    release();
    expect(await answering).toMatchObject({ ok: true, approval: { status: "executed" } });
  });
});

describe("ApprovalService.answer：资金写只认手机批准（ADR-0306 §7，SIG-186）", () => {
  function fundsHarness() {
    const db = setup("2026-10-31T00:00:00.000Z");
    const bot = seedBot(db.repos);
    const executed: string[] = [];
    const record = (action: string) => async () => {
      executed.push(action);
      return { ok: true, result: { ok: true } };
    };
    const service = new ApprovalService({
      repository: db.repos.approvals,
      deadlines: { arm: () => Promise.resolve() },
      // 同组合根：资金写的声明归交易执行环境（只认手机）
      specs: {
        persistent_change: persistentChangeApprovalKindSpec(),
        venue_write: venueWriteApprovalKindSpec(),
      },
      executors: {
        place_order: record("place_order"),
        start_live_deployment: record("start_live_deployment"),
      },
      lastMessageId: async () => "m1",
      onResolved: () => undefined,
      now: db.now,
    });
    const request = (
      kind: "venue_write" | "persistent_change",
      action: string,
      toolCallId: string,
    ) =>
      service.request({
        botId: bot.botId,
        kind,
        action,
        intent: { coin: "BTC", toolCallId },
        sourceRunId: null,
        sourceToolCallId: toolCallId,
        taintSources: [],
      });
    return { ...db, bot, service, executed, request };
  }

  it.each(["web", "desktop", "telegram"] as const)(
    "venue_write 由 %s 批准 → phone_required，不执行、卡仍 pending",
    async (client) => {
      const h = fundsHarness();
      const { approval } = await h.request("venue_write", "place_order", "call_1");
      expect(await h.service.answer(h.bot.botId, approval.id, true, client)).toEqual({
        ok: false,
        error: "phone_required",
      });
      expect(h.executed).toEqual([]);
      expect(h.repos.approvals.get(approval.id)?.status).toBe("pending");
    },
  );

  it("venue_write 由 mobile 批准 → 正常执行", async () => {
    const h = fundsHarness();
    const { approval } = await h.request("venue_write", "place_order", "call_1");
    expect(await h.service.answer(h.bot.botId, approval.id, true, "mobile")).toMatchObject({
      ok: true,
      approval: { status: "executed", decidedBy: "mobile" },
    });
    expect(h.executed).toEqual(["place_order"]);
  });

  it.each(["web", "desktop", "mobile"] as const)(
    "venue_write 由 %s 拒绝 → denied（拒绝不限端）",
    async (client) => {
      const h = fundsHarness();
      const { approval } = await h.request("venue_write", "place_order", "call_1");
      expect(await h.service.answer(h.bot.botId, approval.id, false, client)).toMatchObject({
        ok: true,
        approval: { status: "denied", decidedBy: client },
      });
      expect(h.executed).toEqual([]);
    },
  );
});

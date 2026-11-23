import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { BotPushIntentSchema, type BotPushIntent } from "@sigla/notifications/contract";
import { webhookRunOutcomeOf, type RunDelivery, type RunHit } from "@sigla/routines/server";

import { CONDITION, seedBot, setup } from "../infrastructure/sqlite/__fixtures__/ownerDbHarness";
import { PushService } from "./PushService";

const OWNER = "11111111-1111-4111-8111-111111111111";
const HIT: RunHit = {
  conditionIndex: 0,
  kind: "liquidation_distance",
  coin: "BTC",
  observed: "0.0712",
  threshold: "0.1",
  checkedAt: "2026-10-24T08:00:00.000Z",
  dataTime: "2026-10-24T08:00:00.000Z",
};

function harness(quota = { perDay: 30, cooldownMin: 60 }) {
  const db = setup();
  db.repos.owner.ensure({ userId: OWNER, masterAddress: "0x" + "ab".repeat(20) });
  const bot = seedBot(db.repos);
  const routine = db.repos.routines.create({
    botId: bot.botId,
    name: "Risk watch",
    task: "Explain the hit",
    trigger: CONDITION,
    modelSlot: "check",
    enabled: true,
    nextFireAt: null,
  });
  const sent: BotPushIntent[] = [];
  let failing: false | "write" | "shape" = false;
  const service = new PushService({
    db: db.repos,
    routines: {
      lastPushedAt: (routineId) => db.repos.routines.get(routineId)?.lastPushedAt,
      markPushed: (routineId) => db.repos.routines.markPushed(routineId),
      webhookRunOutcome: webhookRunOutcomeOf,
    },
    quota: () => Promise.resolve(quota),
    // 同真 outbox：入表时按 topic schema 校验一次（形状不合抛 ZodError）。
    enqueue: (intent) => {
      if (failing === "shape") BotPushIntentSchema.parse({ ...intent, kind: "nope" });
      BotPushIntentSchema.parse(intent);
      if (failing === "write") throw new Error("outbox write failed");
      sent.push(intent);
    },
    now: () => new Date(Date.parse("2026-10-24T08:00:00.000Z") + elapsed),
    ownerId: () => OWNER,
  });
  let elapsed = 0;
  let runSeq = 0;
  const hitRun = () =>
    db.repos.runs.start({
      runId: `run-${String((runSeq += 1))}`,
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: [HIT],
      firstMessageId: `msg-${String(runSeq)}`,
    });
  const fire = () => service.routineHit(db.repos.routines.get(routine.routineId)!, hitRun(), [HIT]);
  const advance = (ms: number) => {
    elapsed += ms;
    db.advance(ms);
  };
  return {
    ...db,
    bot,
    routine,
    service,
    sent,
    fire,
    advance,
    fail: (value: false | "write" | "shape" = "write") => {
      failing = value;
    },
  };
}

const CREDENTIAL_NOTICE = {
  key: "credential_invalid",
  provider: "DeepSeek",
  scope: "both",
} as const;

describe("PushService.routineHit：冷却 1 h、每日配额、收尾推送", () => {
  it("命中投一条：锁屏只有模板键 + 事件类型 + 币种，payload 字段白名单", async () => {
    const h = harness();
    expect(await h.fire()).toBe("pushed");
    const [intent] = h.sent;
    expect(intent).toEqual({
      v: 1,
      kind: "bot",
      intentId: "run-1:0",
      userId: OWNER,
      thread: { botId: h.bot.botId, botName: "Scout", messageId: "msg-1" },
      template: { key: "routine_hit", event: "liquidation_distance", coin: "BTC" },
      expiresAt: "2026-10-24T09:00:00.000Z",
    });
    // 白名单：观测值 / 阈值 / 方向 / 地址 / 模型文本一个都不进意图。
    const serialized = JSON.stringify(intent);
    for (const leaked of ["0.0712", "0.1", "0xabab", "Explain the hit"])
      expect(serialized).not.toContain(leaked);
    expect(h.repos.routines.get(h.routine.routineId)?.lastPushedAt).toBe(
      "2026-10-24T08:00:00.000Z",
    );
    expect(h.repos.quota.get("2026-10-24", "push")).toBe(1);
  });

  it("同 Routine 冷却期内的命中只落线程；满 cooldownMin 后再推", async () => {
    const h = harness();
    await h.fire();
    h.advance(59 * 60_000);
    expect(await h.fire()).toBe("cooldown");
    h.advance(60_000);
    expect(await h.fire()).toBe("pushed");
    expect(h.sent.map((intent) => intent.intentId)).toEqual(["run-1:0", "run-3:0"]);
    expect(h.repos.quota.get("2026-10-24", "push")).toBe(2);
  });

  it("达上限当日只发一次 push_quota_exhausted 收尾推送，之后只落线程；次日 UTC 重置", async () => {
    const h = harness({ perDay: 2, cooldownMin: 0 });
    expect(await h.fire()).toBe("pushed");
    expect(await h.fire()).toBe("pushed");
    expect(await h.fire()).toBe("quota_exhausted");
    expect(await h.fire()).toBe("quota_exceeded");
    expect(h.sent.map((intent) => [intent.intentId, intent.template.key])).toEqual([
      ["run-1:0", "routine_hit"],
      ["run-2:0", "routine_hit"],
      ["run-3:1", "push_quota_exhausted"],
    ]);
    expect(await h.service.quotaView()).toEqual({
      day: "2026-10-24",
      perDay: 2,
      used: 2,
      remaining: 0,
    });
    h.advance(86_400_000);
    expect(await h.fire()).toBe("pushed");
  });

  it("静音的 bot：回 muted、不投不扣配额不进冷却（收尾推送也不发）；取消静音即恢复", async () => {
    const h = harness({ perDay: 1, cooldownMin: 60 });
    h.repos.bots.update(h.bot.botId, { notificationsMuted: true });
    expect(await h.fire()).toBe("muted");
    expect(await h.fire()).toBe("muted");
    expect(h.sent).toEqual([]);
    expect(h.repos.quota.get("2026-10-24", "push")).toBe(0);
    expect(h.repos.routines.get(h.routine.routineId)?.lastPushedAt).toBeNull();
    h.repos.bots.update(h.bot.botId, { notificationsMuted: false });
    expect(await h.fire()).toBe("pushed");
  });

  it("意图入 outbox 失败：回 send_failed、不进冷却（下一次命中还能推）", async () => {
    const h = harness();
    h.fail("write");
    expect(await h.fire()).toBe("send_failed");
    expect(h.repos.routines.get(h.routine.routineId)?.lastPushedAt).toBeNull();
    h.fail(false);
    expect(await h.fire()).toBe("pushed");
  });

  it("意图形状不合（入表时的唯一一次契约校验抛 ZodError）：照抛，不当成 send_failed 吞掉（SIG-52 review #10）", async () => {
    const h = harness();
    h.fail("shape");
    await expect(h.fire()).rejects.toBeInstanceOf(ZodError);
    expect(h.sent).toEqual([]);
  });
});

describe("PushService.ownerNotice：系统通知不计配额", () => {
  it("凭证失效投一条无线程目标的通知，不动 quota_counters；幂等键按触发时刻派生", async () => {
    const h = harness({ perDay: 0, cooldownMin: 60 });
    expect(await h.service.credentialNotice(CREDENTIAL_NOTICE, "2026-10-24T08:00:00.000Z")).toBe(
      "pushed",
    );
    expect(h.sent).toEqual([
      expect.objectContaining({
        intentId: `owner:credential_invalid:${String(Date.parse("2026-10-24T08:00:00.000Z"))}`,
        thread: null,
        template: CREDENTIAL_NOTICE,
        expiresAt: "2026-10-25T08:00:00.000Z",
      }),
    ]);
    expect(h.repos.quota.get("2026-10-24", "push")).toBe(0);
  });

  it("所有者非活跃时凭证类不投；休眠预告照投", async () => {
    const h = harness();
    h.repos.owner.setStatus("dormant", null);
    expect(
      await h.service.credentialNotice(
        { key: "credential_out_of_credit", provider: "DeepSeek", scope: "check" },
        "2026-10-24T08:00:00.000Z",
      ),
    ).toBe("skipped");
    expect(await h.service.ownerNotice("owner_dormant", "2026-10-24T08:00:00.000Z")).toBe("pushed");
    expect(h.sent.map((intent) => intent.template.key)).toEqual(["owner_dormant"]);
  });
});

describe("PushService.delegationExpiringNotice：续期提醒注明依赖它的实盘部署数（SIGLA-2152）", () => {
  it("有数就带上（只带数量）；没有就是原来的提醒", async () => {
    const h = harness({ perDay: 0, cooldownMin: 60 });

    expect(await h.service.delegationExpiringNotice(2, "2026-10-24T08:00:00.000Z")).toBe("pushed");
    expect(await h.service.delegationExpiringNotice(null, "2026-10-25T08:00:00.000Z")).toBe(
      "pushed",
    );

    expect(h.sent.map((intent) => intent.template)).toEqual([
      { key: "delegation_expiring", liveDeployments: 2 },
      { key: "delegation_expiring" },
    ]);
  });
});

describe("PushService.desktopConfirmation：动作确认推审批手机（SIGLA-2253 / 2261）", () => {
  it("没有审批手机就不推（不投给别的手机）", async () => {
    const h = harness({ perDay: 0, cooldownMin: 60 });
    expect(
      await h.service.desktopConfirmation({
        requestId: "q-0",
        expiresAt: "2026-10-24T08:05:00.000Z",
        approverSessions: [],
      }),
    ).toBe("no_target");
    expect(h.sent).toEqual([]);
  });

  it("无线程目标、不计配额、不看静音；幂等键按 requestId，有效期 = 确认截止；带去重后的审批手机会话定向投递", async () => {
    const h = harness({ perDay: 0, cooldownMin: 60 });
    h.repos.bots.update(h.bot.botId, { notificationsMuted: true });
    expect(
      await h.service.desktopConfirmation({
        requestId: "q-1",
        expiresAt: "2026-10-24T08:05:00.000Z",
        approverSessions: ["s-1", "s-2", "s-1"],
      }),
    ).toBe("pushed");
    expect(h.sent).toEqual([
      expect.objectContaining({
        intentId: "desktop_confirmation:q-1",
        thread: null,
        template: { key: "desktop_confirmation", requestId: "q-1", sessions: ["s-1", "s-2"] },
        expiresAt: "2026-10-24T08:05:00.000Z",
      }),
    ]);
    expect(h.repos.quota.get("2026-10-24", "push")).toBe(0);
  });
});

describe("PushService.routineApproval：Routine 下单转人审进 inbox + 推送（SIGLA-1835）", () => {
  const pendingApproval = (t: ReturnType<typeof harness>, runId: string) =>
    t.repos.approvals.create({
      botId: t.bot.botId,
      kind: "venue_write",
      action: "hl__place_order",
      intentHash: `hash-${runId}`,
      intent: { coin: "BTC" },
      preview: null,
      sourceRunId: runId,
      sourceToolCallId: "call_1",
      reasonCodes: ["routine_budget_exhausted"],
      deadline: Date.parse("2026-10-24T08:30:00.000Z"),
    });

  it("投一条定位到该 Run 线程消息的推送：只有模板键 + 原因，有效期 = 审批 deadline；同一 Run 刚推过命中也不被冷却挡", async () => {
    const t = harness();
    const run = t.repos.runs.start({
      runId: "run-a",
      botId: t.bot.botId,
      source: "routine",
      routineId: t.routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: [HIT],
      firstMessageId: "msg-a",
    });
    expect(await t.service.routineHit(t.routine, run, [HIT])).toBe("pushed");
    const approval = pendingApproval(t, run.runId);
    expect(await t.service.routineApproval(approval, "budget_exhausted")).toBe("pushed");
    expect(t.sent.at(-1)).toEqual({
      v: 1,
      kind: "bot",
      intentId: `approval:${approval.id}`,
      userId: OWNER,
      thread: { botId: t.bot.botId, botName: "Scout", messageId: "msg-a" },
      template: { key: "routine_approval", reason: "budget_exhausted" },
      expiresAt: "2026-10-24T08:30:00.000Z",
    });
  });

  it("静音的 bot 不推；当日配额用完不推（卡照样在线程里）", async () => {
    const muted = harness();
    const run = muted.repos.runs.start({
      botId: muted.bot.botId,
      source: "routine",
      routineId: muted.routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: "msg-b",
    });
    muted.repos.bots.update(muted.bot.botId, { notificationsMuted: true });
    expect(
      await muted.service.routineApproval(pendingApproval(muted, run.runId), "needs_review"),
    ).toBe("muted");
    const full = harness({ perDay: 0, cooldownMin: 60 });
    const run2 = full.repos.runs.start({
      botId: full.bot.botId,
      source: "routine",
      routineId: full.routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: "msg-c",
    });
    expect(
      await full.service.routineApproval(pendingApproval(full, run2.runId), "needs_review"),
    ).toBe("quota_exceeded");
    expect(muted.sent).toHaveLength(0);
    expect(full.sent).toHaveLength(0);
  });
});

describe("PushService.channelApproval：Telegram 发起的资金写推到手机（SIGLA-2471，ADR-0306 §7）", () => {
  it("定位到该 Run 的线程消息，锁屏只有模板键；不计配额、不看静音；有效期 = 审批 deadline", async () => {
    const t = harness({ perDay: 0, cooldownMin: 60 });
    t.repos.bots.update(t.bot.botId, { notificationsMuted: true });
    const run = t.repos.runs.start({
      botId: t.bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: "msg-tg",
    });
    const approval = t.repos.approvals.create({
      botId: t.bot.botId,
      kind: "venue_write",
      action: "hl__place_order",
      intentHash: "hash-tg",
      intent: { coin: "BTC" },
      preview: null,
      sourceRunId: run.runId,
      sourceToolCallId: "call_1",
      reasonCodes: ["per_trade_confirmation"],
      deadline: Date.parse("2026-10-24T08:05:00.000Z"),
    });
    expect(await t.service.channelApproval(approval)).toBe("pushed");
    expect(t.sent.at(-1)).toEqual({
      v: 1,
      kind: "bot",
      intentId: `approval:${approval.id}`,
      userId: OWNER,
      thread: { botId: t.bot.botId, botName: "Scout", messageId: "msg-tg" },
      template: { key: "channel_approval" },
      expiresAt: "2026-10-24T08:05:00.000Z",
    });
    expect(t.repos.quota.get("2026-10-24", "push")).toBe(0);
  });
});

describe("PushService.routineWebhook（SIGLA-2446，ADR-0305 §8）", () => {
  const DELIVERY: RunDelivery = {
    deliveryId: "dlv-1",
    receivedAt: "2026-10-24T07:59:00.000Z",
    signal: {},
    extras: {},
    notes: [],
    rest: "",
    restTruncated: false,
    test: false,
  };
  const isVenueWrite = (tool: string) => tool.startsWith("hl__place");
  type Ledger = "executed" | "unresolved" | "not_executed" | "denied_call" | "done" | "failed";
  type T = ReturnType<typeof harness>;
  let seq = 0;

  /** 起一个 webhook Run，按 `ledger` 摆好执行账本，再收尾。 */
  const webhookRun = (t: T, ledger: Ledger, opts: { readonly approval?: boolean } = {}) => {
    seq += 1;
    const runId = `wh-run-${String(seq)}`;
    t.repos.runs.start({
      runId,
      botId: t.bot.botId,
      source: "routine",
      routineId: t.routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      delivery: DELIVERY,
      firstMessageId: `wh-msg-${String(seq)}`,
    });
    const approve = (decidedBy: "policy") => {
      const approval = t.repos.approvals.create({
        botId: t.bot.botId,
        kind: "venue_write",
        action: "hl__place_order",
        intentHash: `wh-hash-${runId}`,
        intent: { coin: "BTC" },
        preview: null,
        sourceRunId: runId,
        sourceToolCallId: `call-${runId}`,
        reasonCodes: [],
        deadline: Date.parse("2026-10-24T08:05:00.000Z"),
      });
      t.repos.approvals.transition(approval.id, "pending", { status: "approved", decidedBy });
      return approval;
    };
    const writeCall = (ok: boolean) =>
      t.repos.runs.appendToolCall(
        {
          runId,
          tool: "hl__place_order",
          ok,
          errorCode: ok ? null : "exceeds_order_notional",
          durationMs: 10,
          hlWeight: 0,
          sourceUrls: null,
        },
        { isSearch: false, taintSources: [] },
      );
    if (ledger === "executed") {
      writeCall(true);
      const approval = approve("policy");
      t.repos.approvals.transition(approval.id, "approved", {
        status: "executed",
        result: {},
        receiptAnchor: null,
      });
    } else if (ledger === "unresolved") {
      // 提交结果不明（执行账本停在 unresolved）：交易执行环境把审批收成 failed / `submission_unresolved`，bot 的投影只看到这个（SIG-88）
      writeCall(true);
      const approval = approve("policy");
      t.repos.approvals.transition(approval.id, "approved", {
        status: "failed",
        result: { ok: false, error: "submission_unresolved" },
        receiptAnchor: null,
      });
    } else if (ledger === "not_executed") {
      writeCall(true);
      const approval = approve("policy");
      t.repos.approvals.transition(approval.id, "approved", {
        status: "failed",
        result: {},
        receiptAnchor: null,
      });
    } else if (ledger === "denied_call") {
      writeCall(false);
    }
    if (opts.approval === true) {
      t.repos.approvals.create({
        botId: t.bot.botId,
        kind: "venue_write",
        action: "hl__place_order",
        intentHash: `wh-pending-${runId}`,
        intent: { coin: "ETH" },
        preview: null,
        sourceRunId: runId,
        sourceToolCallId: `call-pending-${runId}`,
        reasonCodes: ["webhook_action_mismatch"],
        deadline: Date.parse("2026-10-24T08:05:00.000Z"),
      });
    }
    t.repos.runs.finish(
      runId,
      ledger === "failed"
        ? { status: "failed", failureReason: "internal", lastMessageId: null }
        : { status: "succeeded", lastMessageId: null },
    );
    return t.repos.runs.get(runId)!;
  };
  const push = (t: T, ledger: Ledger, opts?: { readonly approval?: boolean }) =>
    t.service.routineWebhook(webhookRun(t, ledger, opts), isVenueWrite);
  const outcomeOf = (intent: BotPushIntent | undefined) =>
    intent?.template.key === "routine_webhook" ? intent.template.outcome : null;

  it("按执行账本判结局：已挂上 / 账本悬而未决 = executed；被拒 / 执行失败 = not_executed；没写 = done；Run 失败 = failed", async () => {
    const cases: readonly [Ledger, string][] = [
      ["executed", "executed"],
      ["unresolved", "executed"],
      ["not_executed", "not_executed"],
      ["denied_call", "not_executed"],
      ["done", "done"],
      ["failed", "failed"],
    ];
    for (const [ledger, expected] of cases) {
      const t = harness();
      expect(await push(t, ledger)).toBe("pushed");
      expect(outcomeOf(t.sent.at(-1))).toBe(expected);
    }
  });

  it("锁屏只带结局、定位到来件卡（Run 的输入消息），1 h 过期", async () => {
    const t = harness();
    await push(t, "executed");
    expect(t.sent).toEqual([
      {
        v: 1,
        kind: "bot",
        intentId: `wh-run-${String(seq)}:0`,
        userId: OWNER,
        thread: { botId: t.bot.botId, botName: "Scout", messageId: `wh-msg-${String(seq)}` },
        template: { key: "routine_webhook", outcome: "executed" },
        expiresAt: "2026-10-24T09:00:00.000Z",
      },
    ]);
  });

  it("冷却：executed / not_executed 不受冷却；done / failed 冷却期内只落线程", async () => {
    for (const [ledger, expected] of [
      ["executed", "pushed"],
      ["unresolved", "pushed"],
      ["not_executed", "pushed"],
      ["denied_call", "pushed"],
      ["done", "cooldown"],
      ["failed", "cooldown"],
    ] as const) {
      const t = harness();
      expect(await push(t, "done")).toBe("pushed");
      t.advance(10 * 60_000);
      expect(await push(t, ledger)).toBe(expected);
      // 冷却过后 done / failed 照推
      t.advance(60 * 60_000);
      expect(await push(t, ledger)).toBe("pushed");
    }
  });

  it("静音：四种结局都不推、不计配额、不刷新 lastPushedAt", async () => {
    for (const ledger of ["executed", "not_executed", "done", "failed"] as const) {
      const t = harness();
      t.repos.bots.update(t.bot.botId, { notificationsMuted: true });
      expect(await push(t, ledger)).toBe("muted");
      expect(t.sent).toHaveLength(0);
      expect(t.repos.quota.get("2026-10-24", "push")).toBe(0);
      expect(t.repos.routines.get(t.routine.routineId)!.lastPushedAt).toBeNull();
    }
  });

  it("审批优先：Run 中途转了审批就不推结局（不论账本、冷却、静音），也不占配额", async () => {
    for (const ledger of ["executed", "not_executed", "done", "failed"] as const) {
      for (const muted of [false, true]) {
        const t = harness();
        t.repos.bots.update(t.bot.botId, { notificationsMuted: muted });
        expect(await push(t, ledger, { approval: true })).toBe("approval_pushed");
        expect(t.sent).toHaveLength(0);
        expect(t.repos.quota.get("2026-10-24", "push")).toBe(0);
      }
    }
  });

  it("每日配额沿用现行：动钱的也计配额，刚满投一次收尾推送，再往后只落线程", async () => {
    const t = harness({ perDay: 1, cooldownMin: 60 });
    expect(await push(t, "executed")).toBe("pushed");
    expect(await push(t, "executed")).toBe("quota_exhausted");
    expect(t.sent.at(-1)!.template).toEqual({ key: "push_quota_exhausted" });
    expect(await push(t, "not_executed")).toBe("quota_exceeded");
    expect(t.sent).toHaveLength(2);
  });

  it("实际送出才刷新 lastPushedAt：投递失败不进冷却，下一次 done 照推", async () => {
    const t = harness();
    t.fail("write");
    expect(await push(t, "done")).toBe("send_failed");
    expect(t.repos.routines.get(t.routine.routineId)!.lastPushedAt).toBeNull();
    t.fail(false);
    expect(await push(t, "done")).toBe("pushed");
    expect(t.repos.routines.get(t.routine.routineId)!.lastPushedAt).toBe(
      "2026-10-24T08:00:00.000Z",
    );
  });

  it("不是 webhook Run（没有来件）= no_target", async () => {
    const t = harness();
    const run = t.repos.runs.start({
      botId: t.bot.botId,
      source: "routine",
      routineId: t.routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: "msg-z",
    });
    expect(await t.service.routineWebhook(run, isVenueWrite)).toBe("no_target");
  });
});

describe("PushService.webhookDailyLimitNotice（SIGLA-2446）", () => {
  it("所有者级、不看 bot 静音、不计配额；同一 Routine 同一 UTC 日同一幂等键", async () => {
    const t = harness({ perDay: 0, cooldownMin: 60 });
    t.repos.bots.update(t.bot.botId, { notificationsMuted: true });
    expect(await t.service.webhookDailyLimitNotice(t.routine.routineId)).toBe("pushed");
    t.advance(60_000);
    expect(await t.service.webhookDailyLimitNotice(t.routine.routineId)).toBe("pushed");
    expect(t.sent).toHaveLength(2);
    expect(t.sent[0]).toMatchObject({
      thread: null,
      template: { key: "webhook_daily_limit" },
      intentId: `owner:webhook_daily_limit:${t.routine.routineId}:${String(Date.parse("2026-10-24T00:00:00.000Z"))}`,
    });
    // server 按 intentId 去重：同日第二次（标记竞态时）撞同一个键
    expect(t.sent[1]!.intentId).toBe(t.sent[0]!.intentId);
    expect(t.repos.quota.get("2026-10-24", "push")).toBe(0);
  });
});

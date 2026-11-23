import { describe, expect, it, vi } from "vitest";

import {
  MORNING_BRIEF_TEMPLATE as MORNING_BRIEF_BOT_TEMPLATE,
  RISK_WATCH_TEMPLATE as RISK_WATCH_BOT_TEMPLATE,
  TRADE_REVIEW_TEMPLATE as TRADE_REVIEW_BOT_TEMPLATE,
} from "@sigla/bot/server";
import {
  CreateRoutineRequestSchema,
  MAX_FIRE_LATENESS_MS,
  RoutineService,
  RunRejectedError,
  templateRoutineTrigger,
  TriggerSchema,
  UpdateRoutineRequestSchema,
  type ProposalOrigin,
  type RoutineFireContext,
} from "@sigla/routines/server";

import { SCHEDULE, seedBot } from "../../../tests/testing/ownerStoresHarness";
import {
  ACTIVE_ACTIVATION,
  byokAccess,
  conditionPorts,
  connect,
  form,
  harness,
  instantiateTemplate,
  LIMITS,
  noTradeGrants,
  routineServiceOf,
} from "../../../tests/testing/routineServiceHarness";
import { ownerTemplateOf, type OwnerTemplate } from "../ownerTemplates";
import { FromTemplateRequestSchema } from "../templateInstantiation";

// 模板 = 核心模板常量 + routines 预置的触发器（组合根同一份拼法）
const MORNING_BRIEF_TEMPLATE = ownerTemplateOf(MORNING_BRIEF_BOT_TEMPLATE);
const RISK_WATCH_TEMPLATE = ownerTemplateOf(RISK_WATCH_BOT_TEMPLATE);
const TRADE_REVIEW_TEMPLATE = ownerTemplateOf(TRADE_REVIEW_BOT_TEMPLATE);

// 主缝摆设见 `__fixtures__/routineServiceHarness`。条件 Routine 的用例在 `RoutineService.conditions.test.ts`。

const ACTIVE = { modelAccess: "ok", ownerStatus: "active", access: "ok" } as const;

function fireContext(
  activation: Awaited<ReturnType<RoutineFireContext["activation"]>> = ACTIVE,
  submit: RoutineFireContext["submit"] = () => Promise.resolve(),
): RoutineFireContext & { submitted: string[] } {
  const submitted: string[] = [];
  return {
    submitted,
    activation: () => Promise.resolve(activation),
    submit: async (routine, runId) => {
      await submit(routine, runId);
      submitted.push(`${routine.routineId}:${runId}`);
    },
  };
}

describe("RoutineService：task 来源（SIGLA-2027）", () => {
  const PROPOSAL = {
    name: "Desk",
    task: "buy 50 USD of BTC",
    trigger: SCHEDULE,
    modelSlot: "chat",
  };

  function setupWithRuns() {
    const h = harness();
    const bot = seedBot(h.repos);
    const startRun = (runId: string, tainted: boolean) => {
      h.repos.runs.start({
        runId,
        botId: bot.botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "deepseek",
        modelId: "deepseek-v4-flash",
        hits: null,
        firstMessageId: `msg-${runId}`,
      });
      if (tainted) h.repos.runs.addTaintSources(runId, [{ kind: "web", ref: "example.com" }]);
    };
    startRun("clean", false);
    startRun("dirty", true);
    const origin = (runId: string | null, intent: unknown = PROPOSAL): ProposalOrigin => ({
      sourceRunId: runId,
      reasonCodes: ["persistent_change"],
      intent,
    });
    const created = async (runId: string | null) => {
      const result = await h.service.applyProposal(bot.botId, PROPOSAL, LIMITS, origin(runId));
      if (!result.ok) throw new Error("not created");
      return result.routineId;
    };
    return { ...h, bot, origin, created };
  }

  it("确认卡建的 Routine 记来源 Run：干净的可信，污染的 / 查不到的不可信", async () => {
    const t = setupWithRuns();
    const clean = await t.created("clean");
    const dirty = await t.created("dirty");
    const unknown = await t.created(null);
    expect(t.repos.routines.get(clean)!.taskSource).toEqual({
      sourceRunId: "clean",
      untrusted: false,
    });
    expect(t.repos.routines.get(dirty)!.taskSource).toEqual({
      sourceRunId: "dirty",
      untrusted: true,
    });
    expect(t.repos.routines.get(unknown)!.taskSource).toEqual({
      sourceRunId: null,
      untrusted: true,
    });
    // 线上视图带出来，两壳据此出说明
    expect((await t.service.detail(t.bot.botId, dirty))!.routine.taskUntrusted).toBe(true);
    expect((await t.service.detail(t.bot.botId, clean))!.routine.taskUntrusted).toBe(false);
  });

  it("提案里点名的电脑随意图落库（SIGLA-2264）：解析后的 desktopNodeId 写进 Routine", async () => {
    const h = harness(undefined, undefined, [{ nodeId: "n1", name: "MacBook Air", enabled: true }]);
    const bot = seedBot(h.repos);
    const proposal = {
      ...PROPOSAL,
      desktopNodeId: "n1",
      desktopNodeName: "MacBook Air",
      desktopNodeTrusted: false,
    };
    const result = await h.service.applyProposal(bot.botId, proposal, LIMITS, {
      sourceRunId: null,
      reasonCodes: ["persistent_change"],
      intent: proposal,
    });
    if (!result.ok) throw new Error("not created");
    expect(h.repos.routines.get(result.routineId)!.desktopNodeId).toBe("n1");

    // 电脑后来被移除：批准时按普通拒绝回执处理，不是内部错误。
    const removed = await h.service.applyProposal(
      bot.botId,
      { ...proposal, desktopNodeId: "gone" },
      LIMITS,
      { sourceRunId: null, reasonCodes: ["persistent_change"], intent: proposal },
    );
    expect(removed).toMatchObject({ ok: false, error: "desktop_node_not_found" });
  });

  it("表单里 task 的文字改了才清来源；开关 / 自动下单 / 名字，以及原样带上 task 的保存都不动", async () => {
    const t = setupWithRuns();
    const id = await t.created("dirty");
    await t.service.update(t.bot.botId, id, { enabled: false }, LIMITS);
    // 两壳的编辑表单每次保存都带 task：开自动下单那次也是原样带上
    await t.service.update(t.bot.botId, id, { task: PROPOSAL.task }, LIMITS);
    await t.service.update(t.bot.botId, id, { name: "Renamed" }, LIMITS);
    expect(t.repos.routines.get(id)!.taskSource.untrusted).toBe(true);
    await t.service.update(t.bot.botId, id, { task: "buy 20 USD of BTC" }, LIMITS);
    expect(t.repos.routines.get(id)!.taskSource).toEqual({ sourceRunId: null, untrusted: false });
  });

  it("确认卡改 task：按提出它的 Run 记来源；只改触发器不动来源", async () => {
    const t = setupWithRuns();
    const id = await t.created("clean");
    const update = (after: { task: string; trigger: unknown }) => {
      const current = t.repos.routines.get(id)!;
      const intent = {
        routineId: id,
        name: current.name,
        before: { task: current.task, trigger: current.trigger },
        after,
      };
      return t.service.applyUpdateProposal(t.bot.botId, intent, LIMITS, t.origin("dirty", intent));
    };
    expect(await update({ task: "buy 500 USD of DOGE", trigger: SCHEDULE })).toMatchObject({
      ok: true,
    });
    expect(t.repos.routines.get(id)!.taskSource).toEqual({ sourceRunId: "dirty", untrusted: true });

    const fromForm = await t.created("dirty");
    await t.service.update(t.bot.botId, fromForm, { task: "my own words" }, LIMITS);
    const weekly = { ...SCHEDULE, cadence: "weekly", weekday: 1 };
    const current = t.repos.routines.get(fromForm)!;
    await t.service.applyUpdateProposal(
      t.bot.botId,
      {
        routineId: fromForm,
        name: current.name,
        before: { task: current.task, trigger: current.trigger },
        after: { task: current.task, trigger: weekly },
      },
      LIMITS,
      t.origin("dirty"),
    );
    expect(t.repos.routines.get(fromForm)!.taskSource).toEqual({
      sourceRunId: null,
      untrusted: false,
    });
  });

  it("「Edit first」：用户在弹层里改了 task 按用户写的算，task 原样仍按提案来源判", async () => {
    const t = setupWithRuns();
    const form = { ...PROPOSAL, enabled: true };
    const kept = await t.service.applyEditedProposal(t.bot.botId, form, LIMITS, t.origin("dirty"));
    const edited = await t.service.applyEditedProposal(
      t.bot.botId,
      { ...form, task: "my own words" },
      LIMITS,
      t.origin("dirty"),
    );
    if (!kept.ok || !edited.ok) throw new Error("not created");
    expect(t.repos.routines.get(kept.routineId)!.taskSource.untrusted).toBe(true);
    expect(t.repos.routines.get(edited.routineId)!.taskSource).toEqual({
      sourceRunId: null,
      untrusted: false,
    });
  });
});

describe("RoutineService：确认卡改成 webhook（ADR-0305 §10）", () => {
  const WEBHOOK = { type: "webhook", v: 1 } as const;
  const ORIGIN: ProposalOrigin = {
    sourceRunId: null,
    reasonCodes: ["persistent_change"],
    intent: null,
  };

  async function boundRoutine() {
    const h = harness(undefined, undefined, [{ nodeId: "n1", name: "MacBook Air", enabled: true }]);
    const bot = seedBot(h.repos);
    connect(h.repos);
    const created = await h.service.create(bot.botId, form({ desktopNodeId: "n1" }), LIMITS);
    if (created === null || !created.ok) throw new Error("not created");
    // 自动下单授权住执行环境：手机随后在那边开了
    h.grants.set(created.routine.routineId, "50");
    return { ...h, bot, routineId: created.routine.routineId };
  }

  it("批准后清自动下单与电脑绑定；改回定时不恢复", async () => {
    const t = await boundRoutine();
    const before = t.repos.routines.get(t.routineId)!;
    expect(t.grants.get(t.routineId)).toBe("50");
    expect(before.desktopNodeId).toBe("n1");
    const toWebhook = {
      routineId: t.routineId,
      name: before.name,
      before: { task: before.task, trigger: before.trigger },
      after: { task: before.task, trigger: WEBHOOK },
      effects: { autoTradeCleared: true, unboundComputer: { nodeId: "n1", name: "MacBook Air" } },
    };
    expect(
      await t.service.applyUpdateProposal(t.bot.botId, toWebhook, LIMITS, ORIGIN),
    ).toMatchObject({ ok: true });
    const hooked = t.repos.routines.get(t.routineId)!;
    expect(hooked).toMatchObject({ trigger: WEBHOOK, desktopNodeId: null });
    // 授权在执行环境里被撤掉
    expect(t.grants.has(t.routineId)).toBe(false);

    const back = {
      routineId: t.routineId,
      name: hooked.name,
      before: { task: hooked.task, trigger: WEBHOOK },
      after: { task: hooked.task, trigger: SCHEDULE },
    };
    expect(await t.service.applyUpdateProposal(t.bot.botId, back, LIMITS, ORIGIN)).toMatchObject({
      ok: true,
    });
    expect(t.repos.routines.get(t.routineId)).toMatchObject({
      trigger: SCHEDULE,
      desktopNodeId: null,
    });
    expect(t.grants.has(t.routineId)).toBe(false);
  });

  it("卡上的后果与现值不符（提议后开了自动下单 / 改了绑定）→ routine_changed，不清卡上没写的东西", async () => {
    const t = await boundRoutine();
    const current = t.repos.routines.get(t.routineId)!;
    const base = {
      routineId: t.routineId,
      name: current.name,
      before: { task: current.task, trigger: current.trigger },
      after: { task: current.task, trigger: WEBHOOK },
    };
    for (const effects of [
      { autoTradeCleared: false, unboundComputer: { nodeId: "n1", name: "MacBook Air" } },
      { autoTradeCleared: true, unboundComputer: null },
      undefined,
    ]) {
      expect(
        await t.service.applyUpdateProposal(
          t.bot.botId,
          effects === undefined ? base : { ...base, effects },
          LIMITS,
          ORIGIN,
        ),
      ).toMatchObject({ ok: false, error: "routine_changed" });
    }
    expect(t.repos.routines.get(t.routineId)).toMatchObject({ desktopNodeId: "n1" });
    // 没清卡上没写的东西：授权还在
    expect(t.grants.get(t.routineId)).toBe("50");
  });
});

describe("RoutineService：增删改", () => {
  it("建定时 Routine：算 next_fire_at（柏林 08:00 = 次日 07:00Z，已过 DST）并挂 schedule", async () => {
    const { service, repos, armed } = harness();
    const bot = seedBot(repos);
    const result = await service.create(bot.botId, form(), LIMITS);
    expect(result).toMatchObject({ ok: true, routine: { enabled: true, lastRun: null } });
    const routineId = result!.ok ? result!.routine.routineId : "";
    expect(repos.routines.get(routineId)?.nextFireAt).toBe("2026-10-25T07:00:00.000Z");
    expect(armed.get(routineId)).toBe("2026-10-25T07:00:00.000Z");
  });

  it("执行环境读不到授权：视图标 autoTradeUnavailable（≠ 没开）；读得到时为 false（SIG-47）", async () => {
    const h = harness();
    const bot = seedBot(h.repos);
    const created = await h.service.create(bot.botId, form(), LIMITS);
    if (created === null || !created.ok) throw new Error("create failed");
    h.grants.set(created.routine.routineId, "50");
    expect(await h.service.list(bot.botId)).toEqual([
      expect.objectContaining({
        autoTrade: expect.objectContaining({ budgetUsd: "50" }),
        autoTradeUnavailable: false,
      }),
    ]);
    h.grantsReachable.value = false;
    expect(await h.service.list(bot.botId)).toEqual([
      expect.objectContaining({ autoTrade: null, autoTradeUnavailable: true }),
    ]);
    expect(await h.service.detail(bot.botId, created.routine.routineId)).toMatchObject({
      routine: { autoTrade: null, autoTradeUnavailable: true },
    });
  });

  it("关着建：不排程；bot 不存在 → null", async () => {
    const { service, repos, armed } = harness();
    const bot = seedBot(repos);
    const result = await service.create(bot.botId, form({ enabled: false }), LIMITS);
    expect(result).toMatchObject({ ok: true, routine: { enabled: false, nextFireAt: null } });
    expect(armed.size).toBe(0);
    expect(await service.create("nope", form(), LIMITS)).toBeNull();
  });

  it("开着的 Routine 到上限：拒绝新建、拒绝开回来；关着的不占名额", async () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    const limits = { maxActive: 2 };
    expect((await service.create(bot.botId, form(), limits))?.ok).toBe(true);
    expect((await service.create(bot.botId, form(), limits))?.ok).toBe(true);
    expect(await service.create(bot.botId, form(), limits)).toEqual({
      ok: false,
      error: "active_routine_limit",
    });
    const off = await service.create(bot.botId, form({ enabled: false }), limits);
    expect(off?.ok).toBe(true);
    const offId = off!.ok ? off!.routine.routineId : "";
    expect(
      await service.update(
        bot.botId,
        offId,
        UpdateRoutineRequestSchema.parse({ enabled: true }),
        limits,
      ),
    ).toEqual({ ok: false, error: "active_routine_limit" });
    // 已开着的改名不占新名额
    const [first] = repos.routines.listByBot(bot.botId);
    expect(
      (
        await service.update(
          bot.botId,
          first!.routineId,
          UpdateRoutineRequestSchema.parse({ name: "Renamed" }),
          limits,
        )
      ).ok,
    ).toBe(true);
  });

  it("关掉：撤 schedule、next_fire_at 置空；开回来重排；改触发器重排", async () => {
    const { service, repos, armed } = harness();
    const bot = seedBot(repos);
    const created = await service.create(bot.botId, form(), LIMITS);
    const id = created!.ok ? created!.routine.routineId : "";
    const off = UpdateRoutineRequestSchema.parse({ enabled: false });
    expect(await service.update(bot.botId, id, off, LIMITS)).toMatchObject({
      ok: true,
      routine: { enabled: false, nextFireAt: null },
    });
    expect(armed.has(id)).toBe(false);

    await service.update(
      bot.botId,
      id,
      UpdateRoutineRequestSchema.parse({ enabled: true }),
      LIMITS,
    );
    expect(armed.get(id)).toBe("2026-10-25T07:00:00.000Z");

    const weekly = UpdateRoutineRequestSchema.parse({
      trigger: { ...SCHEDULE, cadence: "weekly", weekday: 7, time: "20:00" },
    });
    await service.update(bot.botId, id, weekly, LIMITS);
    // 10-25 是周日，柏林 20:00 CET = 19:00Z
    expect(armed.get(id)).toBe("2026-10-25T19:00:00.000Z");
    expect(repos.routines.get(id)?.nextFireAt).toBe("2026-10-25T19:00:00.000Z");
  });

  it("别的 bot 的 Routine 当不存在；删除撤 schedule、Run 保留", async () => {
    const { service, repos, armed } = harness();
    const bot = seedBot(repos);
    const other = seedBot(repos);
    const created = await service.create(bot.botId, form(), LIMITS);
    const id = created!.ok ? created!.routine.routineId : "";
    expect(await service.detail(other.botId, id)).toBeNull();
    expect(
      await service.update(
        other.botId,
        id,
        UpdateRoutineRequestSchema.parse({ name: "x" }),
        LIMITS,
      ),
    ).toEqual({ ok: false, error: "routine_not_found" });
    expect(await service.remove(other.botId, id)).toBe(false);
    expect(await service.remove(bot.botId, id)).toBe(true);
    expect(armed.has(id)).toBe(false);
    expect(await service.list(bot.botId)).toEqual([]);
  });

  it("请求校验：名字 1~40（去空白后）、task ≤ 2000、触发器过 zod", () => {
    expect(
      CreateRoutineRequestSchema.safeParse({ name: "  ", task: "x", trigger: SCHEDULE }).success,
    ).toBe(false);
    expect(
      CreateRoutineRequestSchema.safeParse({ name: "x".repeat(41), task: "x", trigger: SCHEDULE })
        .success,
    ).toBe(false);
    expect(
      CreateRoutineRequestSchema.safeParse({ name: "x", task: "x".repeat(2001), trigger: SCHEDULE })
        .success,
    ).toBe(false);
    expect(
      CreateRoutineRequestSchema.safeParse({
        name: "x",
        task: "x",
        trigger: { ...SCHEDULE, tz: "+08:00" },
      }).success,
    ).toBe(false);
    expect(
      CreateRoutineRequestSchema.safeParse({
        name: "x",
        task: "x",
        trigger: {
          type: "condition",
          v: 1,
          intervalMin: 5,
          conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.8" }],
        },
      }).success,
    ).toBe(true);
    // 条件不变量：价格 > 0、条件数 1~5、间隔四档
    for (const trigger of [
      { type: "condition", v: 1, intervalMin: 5, conditions: [] },
      {
        type: "condition",
        v: 1,
        intervalMin: 10,
        conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.8" }],
      },
      {
        type: "condition",
        v: 1,
        intervalMin: 5,
        conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "above", price: "0" }],
      },
    ]) {
      expect(CreateRoutineRequestSchema.safeParse({ name: "x", task: "x", trigger }).success).toBe(
        false,
      );
    }
    expect(form()).toMatchObject({ modelSlot: "chat", enabled: true });
    expect(UpdateRoutineRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("RoutineService：模板实例化", () => {
  it("建 Bot（模板键 / 版本）+ 开着的预置 Routine，tz = 设备时区，文案可按 locale 覆盖", async () => {
    const { service, repos, armed } = harness();
    connect(repos);
    const result = await instantiateTemplate(
      service,
      FromTemplateRequestSchema.parse({
        templateKey: "morning_brief",
        timeZone: "Asia/Shanghai",
        copy: { name: "早报员", instructions: "简洁", routineName: "每日早报", task: "给出早报" },
      }),
      LIMITS,
    );
    expect(result).toMatchObject({
      ok: true,
      bot: { name: "早报员", templateKey: "morning_brief" },
      routine: {
        name: "每日早报",
        task: "给出早报",
        modelSlot: "chat",
        enabled: true,
        trigger: { type: "schedule", cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
        // 上海 08:00 = 00:00Z；起始 08:00Z 已过当天 → 次日
        nextFireAt: "2026-10-25T00:00:00.000Z",
      },
    });
    const botId = result.ok ? result.bot.botId : "";
    expect(repos.bots.get(botId)).toMatchObject({ templateVersion: 2, instructions: "简洁" });
    expect(armed.size).toBe(1);
  });

  it("引用模板的官方 skill（SIGLA-2494，ADR-0307 §10）：库里加 morning-brief（范围 = 新 bot），Routine 以 latest 引用；再实例化把新 bot 加入集合", async () => {
    const { service, repos } = harness();
    connect(repos);
    const parse = () =>
      FromTemplateRequestSchema.parse({ templateKey: "morning_brief", timeZone: "UTC" });
    const first = await instantiateTemplate(service, parse(), LIMITS);
    if (!first.ok) throw new Error("not instantiated");
    expect(first.routine.task).toBe(MORNING_BRIEF_TEMPLATE.routine.task);
    expect(repos.skills.officialEntry("morning-brief")).toMatchObject({
      enabled: true,
      scope: { mode: "bots", botIds: [first.bot.botId] },
    });
    const second = await instantiateTemplate(service, parse(), LIMITS);
    if (!second.ok) throw new Error("not instantiated");
    expect(repos.skills.officialEntry("morning-brief")?.scope).toEqual({
      mode: "bots",
      botIds: [first.bot.botId, second.bot.botId].sort(),
    });
    // 删光集合里的 bot 致自动停用（§3.3）后，再实例化把新 bot 加进来即恢复启用
    repos.skills.removeBotFromScopes(first.bot.botId);
    repos.skills.removeBotFromScopes(second.bot.botId);
    expect(repos.skills.officialEntry("morning-brief")?.enabled).toBe(false);
    const third = await instantiateTemplate(service, parse(), LIMITS);
    if (!third.ok) throw new Error("not instantiated");
    expect(repos.skills.officialEntry("morning-brief")).toMatchObject({
      enabled: true,
      scope: { mode: "bots", botIds: [third.bot.botId] },
    });
    // 全员预置的（全部 bot）不被收窄
    const risk = await instantiateTemplate(
      service,
      FromTemplateRequestSchema.parse({ templateKey: "risk_watch", timeZone: "UTC" }),
      LIMITS,
    );
    expect(risk).toMatchObject({ ok: true });
    expect(repos.skills.officialEntry("risk-check")?.scope).toEqual({ mode: "all_bots" });
  });

  it("不给文案用 en-US 源文；复盘员 = 周日 20:00", async () => {
    const { service, repos } = harness();
    connect(repos);
    const result = await instantiateTemplate(
      service,
      FromTemplateRequestSchema.parse({ templateKey: "trade_review", timeZone: "Europe/Berlin" }),
      LIMITS,
    );
    expect(result).toMatchObject({
      ok: true,
      bot: { name: "Trade Review" },
      routine: {
        name: "Weekly trade review",
        trigger: { cadence: "weekly", weekday: 7, time: "20:00", tz: "Europe/Berlin" },
        nextFireAt: "2026-10-25T19:00:00.000Z",
      },
    });
  });

  it("实例化后与模板脱钩：模板常量改了，已建 bot / Routine 不变", async () => {
    const first = harness();
    connect(first.repos);
    const before = await instantiateTemplate(
      first.service,
      FromTemplateRequestSchema.parse({ templateKey: "morning_brief", timeZone: "UTC" }),
      LIMITS,
    );
    const botId = before.ok ? before.bot.botId : "";
    const changed: OwnerTemplate = {
      ...MORNING_BRIEF_TEMPLATE,
      version: 2,
      name: "Changed",
      instructions: "changed",
      routine: {
        ...MORNING_BRIEF_TEMPLATE.routine,
        task: "changed",
        trigger: { ...SCHEDULE, time: "06:00" },
      },
    };
    // 同一个库换一套模板常量（= 发了新版代码）
    const later = routineServiceOf({
      db: first.repos,
      tradeGrants: noTradeGrants,
      activation: () => Promise.resolve(ACTIVE_ACTIVATION),
      conditions: conditionPorts(),
      alarms: { arm: () => Promise.resolve(), disarm: () => Promise.resolve() },
      now: () => new Date("2026-10-24T09:00:00.000Z"),
      newRunId: () => "run-x",
      templates: [changed],
    });
    const again = await instantiateTemplate(
      later,
      FromTemplateRequestSchema.parse({ templateKey: "morning_brief", timeZone: "UTC" }),
      LIMITS,
    );
    expect(again).toMatchObject({ ok: true, bot: { name: "Changed" } });
    expect(first.repos.bots.get(botId)).toMatchObject({ name: "Morning Brief" });
    expect(await later.list(botId)).toEqual([
      expect.objectContaining({
        task: MORNING_BRIEF_TEMPLATE.routine.task,
        trigger: expect.objectContaining({ time: "08:00" }),
      }),
    ]);
  });

  it("没有可用凭证：可看不可启用（不建）；凭证失效同理；到上限拒绝", async () => {
    const { service, repos } = harness();
    const request = FromTemplateRequestSchema.parse({
      templateKey: "morning_brief",
      timeZone: "UTC",
    });
    expect(await instantiateTemplate(service, request, LIMITS)).toEqual({
      ok: false,
      error: "no_credential",
    });
    const credentialId = connect(repos);
    repos.modelCredential.setStatus(credentialId, "invalid_key");
    expect(await instantiateTemplate(service, request, LIMITS)).toEqual({
      ok: false,
      error: "invalid_key",
    });
    repos.modelCredential.setStatus(credentialId, "ok");
    expect(await instantiateTemplate(service, request, { maxActive: 0 })).toEqual({
      ok: false,
      error: "active_routine_limit",
    });
    expect(repos.bots.list()).toEqual([]);
  });

  it("设备时区不是 IANA 名 → 请求校验失败", () => {
    expect(
      FromTemplateRequestSchema.safeParse({ templateKey: "morning_brief", timeZone: "Not/AZone" })
        .success,
    ).toBe(false);
    expect(
      FromTemplateRequestSchema.safeParse({ templateKey: "risk_watch", timeZone: "UTC" }).success,
    ).toBe(true);
  });
});

describe("RoutineService：到点执行", () => {
  async function scheduled() {
    const h = harness();
    const bot = seedBot(h.repos);
    const created = await h.service.create(bot.botId, form(), LIMITS);
    const routineId = created!.ok ? created!.routine.routineId : "";
    return { ...h, bot, routineId, fireAt: h.armed.get(routineId)! };
  }

  function at(h: Awaited<ReturnType<typeof scheduled>>, iso: string) {
    return routineServiceOf({
      db: h.repos,
      tradeGrants: noTradeGrants,
      activation: () => Promise.resolve(ACTIVE_ACTIVATION),
      conditions: conditionPorts(),
      alarms: {
        arm: (id, fireAt) => {
          h.armed.set(id, fireAt);
          return Promise.resolve();
        },
        disarm: (id) => {
          h.armed.delete(id);
          return Promise.resolve();
        },
      },
      now: () => new Date(iso),
      newRunId: () => "run-fired",
    });
  }

  it("生效：发起 routine Run、记上次执行、排下一次（不改写 Routine 行）", async () => {
    const h = await scheduled();
    const before = h.repos.routines.get(h.routineId)!;
    const context = fireContext();
    const outcome = await at(h, "2026-10-25T07:00:20.000Z").fire(h.routineId, h.fireAt, context);
    expect(outcome).toEqual({ kind: "submitted", runId: "run-fired" });
    expect(context.submitted).toEqual([`${h.routineId}:run-fired`]);
    const after = h.repos.routines.get(h.routineId)!;
    expect(after.nextFireAt).toBe("2026-10-26T07:00:00.000Z");
    expect(h.armed.get(h.routineId)).toBe("2026-10-26T07:00:00.000Z");
    expect(after.lastCheckedAt).not.toBeNull();
    expect(after).toMatchObject({
      enabled: before.enabled,
      name: before.name,
      task: before.task,
      trigger: before.trigger,
      updatedAt: before.updatedAt,
    });
  });

  it.each([
    ["enabled=0", "disabled", null],
    ["凭证 invalid_key", "credential", { ...ACTIVE, modelAccess: "credential" }],
    ["所有者 stopped", "owner_inactive", { ...ACTIVE, ownerStatus: "stopped" }],
    ["全局暂停", "paused", { ...ACTIVE, access: "paused" }],
  ] as const)(
    "%s：到点不跑、不补跑，下一个节拍照排；恢复后下一次自动跑，Routine 行未被改写",
    async (_label, blocker, activation) => {
      const h = await scheduled();
      if (activation === null) h.repos.routines.setEnabled(h.routineId, false);
      const before = h.repos.routines.get(h.routineId)!;
      const blocked = fireContext(activation ?? ACTIVE);
      expect(await at(h, "2026-10-25T07:00:05.000Z").fire(h.routineId, h.fireAt, blocked)).toEqual({
        kind: "skipped",
        blocker,
      });
      expect(blocked.submitted).toEqual([]);
      const skipped = h.repos.routines.get(h.routineId)!;
      expect(skipped.nextFireAt).toBe("2026-10-26T07:00:00.000Z");
      expect(skipped.lastCheckedAt).toBeNull();

      // 恢复：活跃上下文；enabled 那一例由用户在 DB 里开回来之外不动任何字段
      if (activation === null) h.repos.routines.setEnabled(h.routineId, true);
      const restored = fireContext();
      const next = h.armed.get(h.routineId)!;
      expect(
        await at(h, "2026-10-26T07:00:05.000Z").fire(h.routineId, next, restored),
      ).toMatchObject({ kind: "submitted" });
      expect(restored.submitted).toHaveLength(1);
      if (activation !== null) {
        expect(h.repos.routines.get(h.routineId)).toMatchObject({
          enabled: true,
          updatedAt: before.updatedAt,
        });
      }
    },
  );

  it("过期的 schedule（改过 / 删了）忽略；晚到超过 15 min 不补跑但照排下一次", async () => {
    const h = await scheduled();
    const context = fireContext();
    expect(
      await at(h, "2026-10-25T07:00:00.000Z").fire(
        h.routineId,
        "2026-10-24T07:00:00.000Z",
        context,
      ),
    ).toEqual({
      kind: "stale",
    });
    const late = new Date(Date.parse(h.fireAt) + MAX_FIRE_LATENESS_MS + 1000).toISOString();
    expect(await at(h, late).fire(h.routineId, h.fireAt, context)).toEqual({ kind: "late" });
    expect(context.submitted).toEqual([]);
    expect(h.armed.get(h.routineId)).toBe("2026-10-26T07:00:00.000Z");
    expect(await at(h, late).fire("missing", h.fireAt, context)).toEqual({ kind: "stale" });
  });

  it("派活时凭证刚失效（RunRejectedError）→ 记作不生效", async () => {
    const h = await scheduled();
    const context = fireContext(ACTIVE, () => Promise.reject(new RunRejectedError("invalid_key")));
    expect(await at(h, "2026-10-25T07:00:01.000Z").fire(h.routineId, h.fireAt, context)).toEqual({
      kind: "skipped",
      blocker: "credential",
    });
  });
});

describe("templateRoutineTrigger：模板预置 Routine 的触发器", () => {
  it("早报员：每天 08:00、对话槽", () => {
    expect(templateRoutineTrigger(MORNING_BRIEF_TEMPLATE, "Asia/Shanghai")).toEqual({
      type: "schedule",
      v: 1,
      cadence: "daily",
      time: "08:00",
      tz: "Asia/Shanghai",
    });
    expect(MORNING_BRIEF_TEMPLATE.routine.modelSlot).toBe("chat");
  });

  it("复盘员：每周日 20:00、对话槽", () => {
    expect(templateRoutineTrigger(TRADE_REVIEW_TEMPLATE, "Europe/Berlin")).toEqual({
      type: "schedule",
      v: 1,
      cadence: "weekly",
      weekday: 7,
      time: "20:00",
      tz: "Europe/Berlin",
    });
    expect(TRADE_REVIEW_TEMPLATE.routine.modelSlot).toBe("chat");
  });

  it("风控巡检：5 min、巡检槽、四条条件（SIGLA-1644 第 8 条）", () => {
    const trigger = templateRoutineTrigger(RISK_WATCH_TEMPLATE, "Europe/Berlin");
    expect(RISK_WATCH_TEMPLATE.routine.modelSlot).toBe("check");
    expect(trigger).toEqual({
      type: "condition",
      v: 1,
      intervalMin: 5,
      conditions: [
        { kind: "liquidation_distance", v: 1, target: { scope: "held" }, thresholdPct: "10" },
        { kind: "margin_ratio", v: 1, threshold: "0.8" },
        { kind: "position_change", v: 1, target: { scope: "all" } },
        {
          kind: "funding_rate",
          v: 1,
          target: { scope: "held" },
          side: "adverse",
          hourlyRatePct: "0.01",
        },
      ],
    });
    expect(TriggerSchema.safeParse(trigger).success).toBe(true);
  });

  it("设备时区非法 ⇒ 实例化抛错", () => {
    expect(() => templateRoutineTrigger(MORNING_BRIEF_TEMPLATE, "Not/AZone")).toThrow();
  });
});

describe("Routine 读模型按模型槽判定", () => {
  it("列表分别投影 chat/check，同槽只读取一次，详情使用自身槽", async () => {
    const h = harness();
    const bot = seedBot(h.repos);
    await h.service.create(bot.botId, form({ modelSlot: "chat" }), LIMITS);
    await h.service.create(bot.botId, form({ modelSlot: "check" }), LIMITS);
    await h.service.create(bot.botId, form({ modelSlot: "check" }), LIMITS);
    const activation = vi.fn(async (slot: "chat" | "check") => ({
      ...ACTIVE_ACTIVATION,
      modelAccess: slot === "check" ? ("credential" as const) : ("ok" as const),
    }));
    const reader = routineServiceOf({
      db: h.repos,
      tradeGrants: noTradeGrants,
      activation,
      conditions: h.conditions,
      alarms: { arm: async () => undefined, disarm: async () => undefined },
      now: () => new Date("2026-10-24T09:00:00.000Z"),
      newRunId: () => "unused",
    });
    const rows = await reader.list(bot.botId);
    expect(rows?.map(({ modelSlot, blocker }) => ({ modelSlot, blocker }))).toEqual([
      { modelSlot: "chat", blocker: null },
      { modelSlot: "check", blocker: "credential" },
      { modelSlot: "check", blocker: "credential" },
    ]);
    expect(activation).toHaveBeenCalledTimes(2);
    const check = rows!.find((row) => row.modelSlot === "check")!;
    expect((await reader.detail(bot.botId, check.routineId))?.routine.blocker).toBe("credential");
    expect(activation).toHaveBeenLastCalledWith("check");
  });
});

import { describe, expect, it } from "vitest";

import {
  RoutineService,
  TEMPLATE_ROUTINE_TRIGGERS,
  UpdateRoutineRequestSchema,
  type ProposalOrigin,
} from "@sigla/routines/server";

import { seedBot } from "../../../tests/testing/ownerStoresHarness";
import {
  byokAccess,
  conditionPorts,
  connect,
  form,
  harness,
  instantiateTemplate,
  LIMITS,
  noTradeGrants,
  routineServiceOf,
  START,
} from "../../../tests/testing/routineServiceHarness";
import { FromTemplateRequestSchema } from "../templateInstantiation";

/** 来源查不到的确认卡（task 来源判定不在本文件测，见 RoutineService.test.ts）。 */
const ORIGIN: ProposalOrigin = { sourceRunId: null, reasonCodes: [], intent: null };

describe("RoutineService：条件 Routine（SIGLA-1661）", () => {
  const PRICE = {
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "above", price: "60000" }],
  } as const;

  it("表单建条件 Routine：不挂逐条 schedule、对齐检查节拍、条件状态待命 + 首检定基线", async () => {
    const { service, repos, armed, conditions } = harness();
    const bot = seedBot(repos);
    const result = await service.create(
      bot.botId,
      form({ trigger: PRICE, modelSlot: "check" }),
      LIMITS,
    );
    const routineId = result!.ok ? result!.routine.routineId : "";
    expect(result).toMatchObject({
      ok: true,
      routine: { nextFireAt: null, lastError: null, checkUnavailable: false },
    });
    expect(armed.size).toBe(0);
    expect(conditions.syncs).toBe(1);
    expect(
      repos.conditionStates.listByRoutine(routineId).map((s) => [s.armed, s.baselinePending]),
    ).toEqual([[true, true]]);
  });

  it("币种用当次 meta 校验：不在主 DEX → unknown_coin；读 meta 失败 → market_data_unavailable；不建", async () => {
    const unknown = harness(undefined, ["ETH"]);
    const bot = seedBot(unknown.repos);
    expect(await unknown.service.create(bot.botId, form({ trigger: PRICE }), LIMITS)).toEqual({
      ok: false,
      error: "unknown_coin",
    });
    const hip3 = {
      ...PRICE,
      conditions: [{ ...PRICE.conditions[0], coin: "xyz:NVDA" }],
    };
    expect(await unknown.service.create(bot.botId, form({ trigger: hip3 }), LIMITS)).toEqual({
      ok: false,
      error: "unknown_coin",
    });
    const down = harness(undefined, null);
    const bot2 = seedBot(down.repos);
    expect(await down.service.create(bot2.botId, form({ trigger: PRICE }), LIMITS)).toEqual({
      ok: false,
      error: "market_data_unavailable",
    });
    expect(unknown.repos.routines.list()).toEqual([]);
    expect(down.repos.routines.list()).toEqual([]);
  });

  it("held / all 不点名币：不读 meta", async () => {
    const { service, repos } = harness(undefined, null);
    const bot = seedBot(repos);
    const held = {
      type: "condition",
      v: 1,
      intervalMin: 15,
      conditions: [
        { kind: "liquidation_distance", v: 1, target: { scope: "held" }, thresholdPct: "10" },
        { kind: "position_change", v: 1, target: { scope: "all" } },
      ],
    };
    expect(await service.create(bot.botId, form({ trigger: held }), LIMITS)).toMatchObject({
      ok: true,
    });
  });

  it("编辑条件 ⇒ 删行重建回待命；只改名字 / 开关不动待命、不重查 meta", async () => {
    const h = harness();
    const bot = seedBot(h.repos);
    const created = await h.service.create(bot.botId, form({ trigger: PRICE }), LIMITS);
    const routineId = created!.ok ? created!.routine.routineId : "";
    h.repos.conditionStates.save({
      routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: { v: 1, checkedAt: START },
    });
    const twoConditions = {
      ...PRICE,
      conditions: [...PRICE.conditions, { kind: "margin_ratio", v: 1, threshold: "0.8" }],
    };
    await h.service.update(
      bot.botId,
      routineId,
      UpdateRoutineRequestSchema.parse({ trigger: twoConditions }),
      LIMITS,
    );
    expect(
      h.repos.conditionStates.listByRoutine(routineId).map((s) => [s.armed, s.baselinePending]),
    ).toEqual([
      [true, true],
      [true, true],
    ]);

    h.repos.conditionStates.save({
      routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: null,
    });
    const offline = routineServiceOf({
      db: h.repos,
      tradeGrants: noTradeGrants,
      activation: () =>
        Promise.resolve({
          modelAccess: "ok" as const,
          ownerStatus: "active" as const,
          access: "ok" as const,
        }),
      conditions: conditionPorts(null),
      alarms: { arm: () => Promise.resolve(), disarm: () => Promise.resolve() },
      now: () => new Date(START),
      newRunId: () => "run-x",
    });
    expect(
      await offline.update(
        bot.botId,
        routineId,
        UpdateRoutineRequestSchema.parse({ name: "Renamed", enabled: false }),
        LIMITS,
      ),
    ).toMatchObject({ ok: true, routine: { name: "Renamed", enabled: false } });
    expect(h.repos.conditionStates.listByRoutine(routineId)[0]?.armed).toBe(false);
  });

  it("关了又开：条件回到待命、首检定基线（关着期间的变化不补报）", async () => {
    const h = harness();
    const bot = seedBot(h.repos);
    const created = await h.service.create(bot.botId, form({ trigger: PRICE }), LIMITS);
    const routineId = created!.ok ? created!.routine.routineId : "";
    h.repos.conditionStates.save({
      routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: { v: 1, checkedAt: START },
    });
    await h.service.update(
      bot.botId,
      routineId,
      UpdateRoutineRequestSchema.parse({ enabled: false }),
      LIMITS,
    );
    expect(h.repos.conditionStates.listByRoutine(routineId)[0]?.armed).toBe(false);
    await h.service.update(
      bot.botId,
      routineId,
      UpdateRoutineRequestSchema.parse({ enabled: true }),
      LIMITS,
    );
    expect(h.repos.conditionStates.listByRoutine(routineId)[0]).toMatchObject({
      armed: true,
      baselinePending: true,
    });
  });

  it("开着的上限按跨 bot 合计：条件 Routine 与定时 Routine 同算", async () => {
    const { service, repos } = harness();
    const a = seedBot(repos);
    const b = seedBot(repos);
    await service.create(a.botId, form(), { maxActive: 2 });
    await service.create(b.botId, form({ trigger: PRICE }), { maxActive: 2 });
    expect(await service.create(b.botId, form({ trigger: PRICE }), { maxActive: 2 })).toEqual({
      ok: false,
      error: "active_routine_limit",
    });
    // 关着建不占名额
    expect(
      await service.create(b.botId, form({ trigger: PRICE, enabled: false }), { maxActive: 2 }),
    ).toMatchObject({ ok: true });
  });

  it("对话提案确认落库：同表单结构、开着建；被拒回结构化原因；入参不过 schema 抛错", async () => {
    const { service, repos, conditions } = harness(undefined, ["BTC"]);
    const bot = seedBot(repos);
    const proposal = { name: "BTC 60k", task: "Tell me", trigger: PRICE, modelSlot: "check" };
    const result = await service.applyProposal(bot.botId, proposal, LIMITS, ORIGIN);
    expect(result).toMatchObject({ ok: true, name: "BTC 60k" });
    expect(repos.routines.list()).toMatchObject([{ enabled: true, modelSlot: "check" }]);
    expect(conditions.syncs).toBe(1);

    expect(
      await service.applyProposal(bot.botId, proposal, { maxActive: 1 }, ORIGIN),
    ).toMatchObject({
      ok: false,
      error: "active_routine_limit",
    });
    const eth = {
      ...proposal,
      trigger: { ...PRICE, conditions: [{ ...PRICE.conditions[0], coin: "ETH" }] },
    };
    expect(await service.applyProposal(bot.botId, eth, LIMITS, ORIGIN)).toMatchObject({
      ok: false,
      error: "unknown_coin",
    });
    await expect(
      service.applyProposal(
        bot.botId,
        { ...proposal, trigger: { type: "condition" } },
        LIMITS,
        ORIGIN,
      ),
    ).rejects.toThrow();
    expect(repos.routines.list()).toHaveLength(1);
  });

  it("风控巡检模板：5 min、巡检槽、四条默认条件，实例化即开、对齐节拍", async () => {
    const { service, repos, conditions } = harness();
    connect(repos);
    const result = await instantiateTemplate(
      service,
      FromTemplateRequestSchema.parse({ templateKey: "risk_watch", timeZone: "UTC" }),
      LIMITS,
    );
    expect(result).toMatchObject({
      ok: true,
      routine: { modelSlot: "check", enabled: true, trigger: TEMPLATE_ROUTINE_TRIGGERS.risk_watch },
    });
    expect(conditions.syncs).toBe(1);
    const routineId = result.ok ? result.routine.routineId : "";
    expect(repos.conditionStates.listByRoutine(routineId)).toHaveLength(4);
  });
});

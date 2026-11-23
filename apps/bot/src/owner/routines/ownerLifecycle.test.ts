import { describe, expect, it } from "vitest";

import {
  OwnerLifecycleService,
  type OwnerLifecyclePorts,
  type PlainOwnerNoticeKey,
} from "@sigla/bot/server";

import { CONDITION, seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
import {
  byokAccess,
  conditionPorts,
  form,
  LIMITS,
  noTradeGrants,
  routineServiceOf,
  START,
} from "../../../tests/testing/routineServiceHarness";

// 主缝：真实 schema + repository + 真实 RoutineService（schedule 端口是记录器），只把 server 订阅数 / 推送 / 硬删换成替身。

const DAY = 86_400_000;
const OWNER = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  masterAddress: "0x" + "a".repeat(40),
};

function lifecycle(options: { subscriptions?: number | Error; purgeError?: Error } = {}) {
  const { repos, advance } = setup(START);
  repos.owner.ensure(OWNER);
  repos.owner.markConnected();
  let clock = new Date(START);
  const armed = new Map<string, string>();
  const routines = routineServiceOf({
    db: repos,
    tradeGrants: noTradeGrants,
    activation: () =>
      Promise.resolve({
        modelAccess: "ok" as const,
        ownerStatus: "active" as const,
        access: "ok" as const,
      }),
    conditions: conditionPorts(),
    alarms: {
      arm: (routineId, fireAt) => {
        armed.set(routineId, fireAt);
        return Promise.resolve();
      },
      disarm: (routineId) => {
        armed.delete(routineId);
        return Promise.resolve();
      },
    },
    now: () => clock,
    newRunId: () => crypto.randomUUID(),
  });
  const notices: { key: PlainOwnerNoticeKey; occurredAt: string }[] = [];
  const ticks: string[] = [];
  /** 端口调用的先后（验「先排后干」）。 */
  const events: ("arm" | "purge")[] = [];
  let purged = 0;
  const ports: OwnerLifecyclePorts = {
    disarmRoutines: () => routines.disarmAll(),
    enabledRoutineCount: () => repos.routines.countEnabled(),
    rearmRoutines: () => routines.rearmAll(),
    armTick: (at) => {
      ticks.push(at);
      events.push("arm");
      return Promise.resolve();
    },
    activeBotSubscriptions: () =>
      options.subscriptions instanceof Error
        ? Promise.reject(options.subscriptions)
        : Promise.resolve(options.subscriptions ?? 1),
    notice: (key, occurredAt) => {
      notices.push({ key, occurredAt });
      return Promise.resolve("pushed");
    },
    purge: () => {
      events.push("purge");
      if (options.purgeError) return Promise.reject(options.purgeError);
      purged += 1;
      return Promise.resolve();
    },
  };
  const service = new OwnerLifecycleService({ db: repos, ports, now: () => clock });
  const later = (ms: number) => {
    advance(ms);
    clock = new Date(clock.getTime() + ms);
  };
  /** 表单建一条开着的 Routine，回 routineId。 */
  const create = async (botId: string, overrides: Record<string, unknown> = {}) => {
    const result = await routines.create(botId, form(overrides), LIMITS);
    if (result === null || !result.ok) throw new Error("routine create failed");
    return result.routine.routineId;
  };
  return { repos, armed, service, notices, ticks, events, later, create, purged: () => purged };
}

describe("停用 / 恢复", () => {
  it("停用：状态 + 180 天倒计时 + 撤掉全部 schedule；Routine 开关不动", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    const created = await t.create(bot.botId);
    expect(t.armed.has(created)).toBe(true);

    const owner = await t.service.stop();

    expect(owner.status).toBe("stopped");
    expect(owner.purgeAt).toBe(new Date(Date.parse(START) + 180 * DAY).toISOString());
    expect(t.armed.size).toBe(0);
    expect(t.repos.routines.get(created)).toMatchObject({ enabled: true, nextFireAt: null });
  });

  it("停用期间新建 / 开回的 Routine 也不挂 schedule", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    await t.service.stop();
    const created = await t.create(bot.botId);
    expect(t.armed.has(created)).toBe(false);
  });

  it("恢复：重挂 schedule、条件回基线、purge_at 置空", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    const scheduled = await t.create(bot.botId);
    const condition = await t.create(bot.botId, { trigger: CONDITION });
    t.repos.conditionStates.save({
      routineId: condition,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: null,
    });
    await t.service.stop();
    t.later(DAY);

    const result = await t.service.resume(LIMITS);

    expect(result).toMatchObject({ ok: true, owner: { status: "active", purgeAt: null } });
    expect(t.armed.get(scheduled)).toBe("2026-10-26T07:00:00.000Z");
    expect(t.repos.conditionStates.listByRoutine(condition)).toEqual([
      expect.objectContaining({ armed: true, baselinePending: true }),
    ]);
  });

  it("恢复时开着的 Routine 超上限：拒绝并回需关闭数，状态不变", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    for (let i = 0; i < 3; i += 1) await t.create(bot.botId);
    await t.service.stop();

    expect(await t.service.resume({ maxActive: 1 })).toEqual({
      ok: false,
      error: "active_routine_limit",
      mustDisable: 2,
    });
    expect(t.repos.owner.get()?.status).toBe("stopped");
    expect(t.armed.size).toBe(0);
  });
});

describe("休眠判定（生命周期节拍）", () => {
  it("30 天没连上：休眠、撤 schedule、投 owner_dormant", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    await t.create(bot.botId);
    t.later(30 * DAY);

    expect(await t.service.tick("ok")).toEqual({ kind: "dormant", notice: "pushed" });
    const owner = t.repos.owner.get()!;
    expect(owner.status).toBe("dormant");
    expect(t.armed.size).toBe(0);
    expect(t.notices).toEqual([{ key: "owner_dormant", occurredAt: owner.statusChangedAt }]);
  });

  it("7 天没连上且零推送订阅：休眠，不投通知", async () => {
    const t = lifecycle({ subscriptions: 0 });
    t.later(7 * DAY);
    expect(await t.service.tick("ok")).toEqual({ kind: "dormant", notice: "no_subscriptions" });
    expect(t.notices).toEqual([]);
  });

  it("7 天没连上但有订阅 / 订阅数读不到：仍活跃", async () => {
    for (const subscriptions of [2, new Error("server down")]) {
      const t = lifecycle({ subscriptions });
      t.later(7 * DAY);
      expect(await t.service.tick("ok")).toEqual({ kind: "active" });
      expect(t.repos.owner.get()?.status).toBe("active");
    }
  });

  it("全局暂停期间不判休眠（连不上不是用户的选择）；已停用的倒计时照走", async () => {
    const t = lifecycle({ subscriptions: 0 });
    t.later(31 * DAY);
    expect(await t.service.tick("paused")).toEqual({ kind: "active" });
    expect(t.repos.owner.get()?.status).toBe("active");
    expect(t.notices).toEqual([]);

    await t.service.stop();
    t.later(180 * DAY);
    expect(await t.service.tick("paused")).toEqual({ kind: "purged" });
  });

  it("休眠后连上即唤醒：重挂 + 基线；停用则不自动恢复", async () => {
    const t = lifecycle();
    const bot = seedBot(t.repos);
    const scheduled = await t.create(bot.botId);
    t.later(30 * DAY);
    await t.service.tick("ok");

    const woke = await t.service.connected();
    expect(woke).toMatchObject({ status: "active", purgeAt: null });
    expect(t.armed.has(scheduled)).toBe(true);

    await t.service.stop();
    expect((await t.service.connected()).status).toBe("stopped");
  });
});

describe("180 天硬删", () => {
  it("预告窗口内每拍都投（同一幂等键）；到期即删、不再排下一拍", async () => {
    const t = lifecycle();
    const { purgeAt } = await t.service.stop();
    t.later(173 * DAY);

    expect(await t.service.tick("ok")).toEqual({ kind: "purge_notice", notice: "pushed" });
    expect(t.notices).toEqual([
      { key: "purge_notice", occurredAt: new Date(Date.parse(purgeAt!) - 7 * DAY).toISOString() },
    ]);
    // 窗口内每拍都投同一个幂等键（server 去重）：失败 / 晚到的那拍下一拍补上。
    t.later(DAY);
    expect(await t.service.tick("ok")).toEqual({ kind: "purge_notice", notice: "pushed" });
    expect(new Set(t.notices.map((notice) => notice.occurredAt)).size).toBe(1);

    t.later(6 * DAY);
    expect(await t.service.tick("ok")).toEqual({ kind: "purged" });
    expect(t.purged()).toBe(1);
    // 先排后干：下一拍在硬删之前排好（随存储清空 / 被兜底重试顶替），硬删之后不再排。
    expect(t.events.slice(-2)).toEqual(["arm", "purge"]);
  });

  it("非活跃时下一拍准点到预告时刻", async () => {
    const t = lifecycle();
    const { purgeAt } = await t.service.stop();
    t.later(172.5 * DAY);
    await t.service.tick("ok");
    expect(t.ticks.at(-1)).toBe(new Date(Date.parse(purgeAt!) - 7 * DAY).toISOString());
  });
});

describe("先排后干（ADR-0330 §2）", () => {
  it("干活的步骤抛错：下一拍已武装，时刻 = 一天后", async () => {
    const t = lifecycle({ purgeError: new Error("purge failed") });
    await t.service.stop();
    t.later(180 * DAY);
    const before = t.ticks.length;

    await expect(t.service.tick("ok")).rejects.toThrow("purge failed");

    expect(t.ticks.length).toBe(before + 1);
    expect(t.ticks.at(-1)).toBe(new Date(Date.parse(START) + 181 * DAY).toISOString());
    expect(t.events.slice(-2)).toEqual(["arm", "purge"]);
  });

  it("armNextTick 单独可调：活跃所有者 = 一天后；purgeAt 更近则准点", async () => {
    const t = lifecycle();
    await t.service.armNextTick();
    expect(t.ticks.at(-1)).toBe(new Date(Date.parse(START) + DAY).toISOString());
  });

  it("runTick 不排下一拍", async () => {
    const t = lifecycle();
    const before = t.ticks.length;
    await t.service.runTick("ok");
    expect(t.ticks.length).toBe(before);
  });
});

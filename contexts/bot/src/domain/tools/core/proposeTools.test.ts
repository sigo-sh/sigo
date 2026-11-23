import { describe, expect, it } from "vitest";

import {
  proposeRoutineInputError,
  ProposeRoutineInputSchema,
  ProposeRoutineUpdateInputSchema,
  routineUpdateIntentOf,
} from "@sigla/routines/server";
import { sameTrigger } from "@sigla/routines/shell";

const SCHEDULE = {
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Asia/Shanghai",
} as const;
const ROUTINE = {
  routineId: "rt-1",
  name: "Morning brief",
  task: "Summarise the market.",
  trigger: SCHEDULE,
  autoTrade: false,
  desktopNodeId: null,
};
const WEBHOOK = { type: "webhook", v: 1 } as const;
const noComputer = (): string | null => null;

describe("propose_routine_update 入参（SIGLA-2018）", () => {
  it("只收 routineId + task / trigger，至少给一项；名字 / 模型槽 / 开关 / 自动下单不在契约里", () => {
    expect(ProposeRoutineUpdateInputSchema.safeParse({ routineId: "rt-1" }).success).toBe(false);
    expect(
      ProposeRoutineUpdateInputSchema.safeParse({ routineId: "rt-1", task: "  New  " }).data,
    ).toEqual({ routineId: "rt-1", task: "New" });
    for (const extra of [
      { name: "x" },
      { modelSlot: "chat" },
      { enabled: false },
      { autoTrade: { budgetUsd: "50" } },
    ]) {
      expect(
        ProposeRoutineUpdateInputSchema.safeParse({ routineId: "rt-1", task: "New", ...extra })
          .success,
      ).toBe(false);
    }
  });
});

describe("routineUpdateIntentOf", () => {
  it("改前取库里现值、改后按入参合并（没给的那项沿用）", () => {
    expect(
      routineUpdateIntentOf(ROUTINE, { routineId: "rt-1", task: "No memes." }, noComputer),
    ).toEqual({
      routineId: "rt-1",
      name: "Morning brief",
      before: { task: "Summarise the market.", trigger: SCHEDULE },
      after: { task: "No memes.", trigger: SCHEDULE },
    });
    const later = { ...SCHEDULE, time: "09:00" };
    expect(
      routineUpdateIntentOf(ROUTINE, { routineId: "rt-1", trigger: later }, noComputer)?.after,
    ).toEqual({
      task: "Summarise the market.",
      trigger: later,
    });
  });

  it("与现值完全一样 → null（不出一张什么都不改的卡）", () => {
    expect(
      routineUpdateIntentOf(
        ROUTINE,
        { routineId: "rt-1", task: ROUTINE.task, trigger: { ...SCHEDULE } },
        noComputer,
      ),
    ).toBeNull();
  });

  it("改成 webhook：快照要清掉的自动下单与绑定的电脑（ADR-0305 §10）", () => {
    const bound = {
      ...ROUTINE,
      autoTrade: true,
      desktopNodeId: "node-1",
    };
    expect(
      routineUpdateIntentOf(bound, { routineId: "rt-1", trigger: WEBHOOK }, (id) =>
        id === "node-1" ? "MacBook Air" : null,
      )?.effects,
    ).toEqual({
      autoTradeCleared: true,
      unboundComputer: { nodeId: "node-1", name: "MacBook Air" },
    });
    // 电脑已被移除：名字取不到，仍写明会解除
    expect(
      routineUpdateIntentOf(bound, { routineId: "rt-1", trigger: WEBHOOK }, noComputer)?.effects
        ?.unboundComputer,
    ).toEqual({ nodeId: "node-1", name: null });
    expect(
      routineUpdateIntentOf(ROUTINE, { routineId: "rt-1", trigger: WEBHOOK }, noComputer)?.effects,
    ).toEqual({ autoTradeCleared: false, unboundComputer: null });
  });

  it("不改成 webhook（含改离 webhook、本就是 webhook 只改 task）不带快照", () => {
    const hook = { ...ROUTINE, trigger: WEBHOOK };
    expect(
      routineUpdateIntentOf(hook, { routineId: "rt-1", trigger: SCHEDULE }, noComputer),
    ).not.toHaveProperty("effects");
    expect(
      routineUpdateIntentOf(hook, { routineId: "rt-1", task: "New." }, noComputer),
    ).not.toHaveProperty("effects");
  });

  it("sameTrigger：规范形逐字段比较", () => {
    expect(sameTrigger(SCHEDULE, { ...SCHEDULE })).toBe(true);
    expect(sameTrigger(SCHEDULE, { ...SCHEDULE, tz: "UTC" })).toBe(false);
  });
});

describe("propose_routine* 入参不再收 skills（ADR-0370）", () => {
  const base = {
    name: "Morning brief",
    task: "Summarise the market.",
    trigger: SCHEDULE,
    modelSlot: "chat",
  } as const;

  it("创建带 skills → 拒；不带 → 通过且结果没有该字段", () => {
    expect(ProposeRoutineInputSchema.safeParse({ ...base, skills: [] }).success).toBe(false);
    const parsed = ProposeRoutineInputSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty("skills");
  });

  it("更新带 skills → 拒；只改 task 照常通过且意图里没有 skills", () => {
    expect(
      ProposeRoutineUpdateInputSchema.safeParse({ routineId: "rt-1", skills: [] }).success,
    ).toBe(false);
    expect(
      routineUpdateIntentOf(ROUTINE, { routineId: "rt-1", task: "New." }, noComputer),
    ).not.toHaveProperty("skills");
  });
});

describe("propose_routine 入参 · webhook（ADR-0305 §9 / §10）", () => {
  const base = { name: "TV alert", task: "Explain the alert.", modelSlot: "chat" } as const;

  it("收 webhook 触发器；令牌 / 地址不在契约里", () => {
    expect(ProposeRoutineInputSchema.safeParse({ ...base, trigger: WEBHOOK }).success).toBe(true);
    expect(
      ProposeRoutineInputSchema.safeParse({ ...base, trigger: { ...WEBHOOK, url: "x" } }).success,
    ).toBe(false);
  });

  it("webhook + 电脑绑定 → invalid_input 的说明；别的组合放行", () => {
    expect(proposeRoutineInputError({ trigger: WEBHOOK, computer: "MacBook Air" })).toMatch(
      /webhook routine cannot use/,
    );
    expect(proposeRoutineInputError({ trigger: WEBHOOK })).toBeNull();
    expect(proposeRoutineInputError({ trigger: SCHEDULE, computer: "MacBook Air" })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import type { Trigger } from "@sigla/routines";

import {
  buildRoutineWrite,
  initRoutineForm,
  isRoutineFormValid,
  withTriggerType,
  type RoutineSeed,
} from "./routineForm";

const scheduleSeed: RoutineSeed = {
  name: "Brief",
  task: "Summarize funding",
  modelSlot: "chat",
  trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
};

describe("routineForm", () => {
  it("空表单不合法，缺省为定时 + 对话槽", () => {
    const state = initRoutineForm(undefined, "Asia/Shanghai");
    expect(state.triggerType).toBe("schedule");
    expect(state.modelSlot).toBe("chat");
    expect(state.schedule.tz).toBe("Asia/Shanghai");
    expect(isRoutineFormValid(state)).toBe(false);
  });

  it("名字 / 任务 trim 后非空才合法", () => {
    const base = initRoutineForm(undefined, "UTC");
    expect(isRoutineFormValid({ ...base, name: "  ", task: "x" })).toBe(false);
    expect(isRoutineFormValid({ ...base, name: "a", task: "  " })).toBe(false);
    expect(isRoutineFormValid({ ...base, name: "a", task: "x" })).toBe(true);
  });

  it("webhook 触发器（SIGLA-2439）：规范形无参数，不带自动下单、不绑电脑", () => {
    const base = withTriggerType(
      {
        ...initRoutineForm(undefined, "UTC"),
        name: "TV alert",
        task: "act on it",
        autoTrade: { enabled: true, budget: "100" },
        desktopNodeId: "n1",
      },
      "webhook",
    );
    expect(base.modelSlot).toBe("chat");
    expect(buildRoutineWrite(base, undefined)).toEqual({
      kind: "create",
      input: {
        name: "TV alert",
        task: "act on it",
        modelSlot: "chat",
        trigger: { type: "webhook", v: 1 },
        enabled: true,
        autoTrade: null,
        desktopNodeId: null,
      },
    });
  });

  it("改 webhook Routine（SIGLA-2445）：自动下单照表单提交（web 上关 / 调低；打开 / 调高由服务端按会话端拒）", () => {
    const trigger = { type: "webhook", v: 1 } as const;
    const state = initRoutineForm(
      {
        name: "TV alert",
        task: "act on it",
        modelSlot: "chat",
        trigger,
        autoTrade: { budgetUsd: "200" },
        desktopNodeId: null,
      },
      "UTC",
    );
    expect(
      buildRoutineWrite({ ...state, autoTrade: { enabled: true, budget: "100" } }, { trigger }),
    ).toMatchObject({ kind: "update", patch: { autoTrade: { budgetUsd: "100" } } });
    expect(
      buildRoutineWrite({ ...state, autoTrade: { enabled: false, budget: "200" } }, { trigger }),
    ).toMatchObject({ kind: "update", patch: { autoTrade: null } });
  });

  it("新建时切触发器形态换缺省模型槽", () => {
    const base = initRoutineForm(undefined, "UTC");
    expect(withTriggerType(base, "condition").modelSlot).toBe("check");
    expect(withTriggerType(withTriggerType(base, "condition"), "schedule").modelSlot).toBe("chat");
  });

  it("条件草稿数值非法时不可提交", () => {
    const base = withTriggerType(initRoutineForm(undefined, "UTC"), "condition");
    const state = { ...base, name: "a", task: "x" };
    const bad = {
      ...state,
      condition: {
        ...state.condition,
        conditions: [{ ...state.condition.conditions[0]!, coin: "BTC", price: "abc" }],
      },
    };
    expect(isRoutineFormValid(bad)).toBe(false);
    expect(buildRoutineWrite(bad, undefined)).toBeNull();
  });

  it("新建载荷恒 enabled", () => {
    const state = initRoutineForm(scheduleSeed, "UTC");
    const write = buildRoutineWrite(state, undefined);
    expect(write?.kind).toBe("create");
    if (write?.kind === "create") expect(write.input.enabled).toBe(true);
  });

  it("编辑时触发器没动不提交它，动了才提交", () => {
    const state = initRoutineForm(scheduleSeed, "UTC");
    const same = buildRoutineWrite(state, scheduleSeed);
    expect(same).toEqual({
      kind: "update",
      patch: { name: "Brief", task: "Summarize funding", modelSlot: "chat", autoTrade: null },
    });
    const moved = buildRoutineWrite(
      { ...state, schedule: { ...state.schedule, time: "09:30" } },
      scheduleSeed,
    );
    expect(moved?.kind === "update" && moved.patch.trigger !== undefined).toBe(true);
  });

  it("条件 Routine 种子回读为条件形态", () => {
    const trigger: Trigger = {
      type: "condition",
      v: 1,
      intervalMin: 15,
      conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.6" }],
    };
    const state = initRoutineForm({ ...scheduleSeed, trigger, modelSlot: "check" }, "UTC");
    expect(state.triggerType).toBe("condition");
    expect(isRoutineFormValid(state)).toBe(true);
  });

  it("允许自动下单（SIGLA-1835）：缺省关；开了预算必填且在界内；载荷带规范化预算，关 = null", () => {
    const state = initRoutineForm(scheduleSeed, "UTC");
    expect(state.autoTrade).toEqual({ enabled: false, budget: "" });
    const on = { ...state, autoTrade: { enabled: true, budget: "" } };
    expect(isRoutineFormValid(on)).toBe(false);
    expect(isRoutineFormValid({ ...on, autoTrade: { enabled: true, budget: "5" } })).toBe(false);
    const write = buildRoutineWrite(
      { ...on, autoTrade: { enabled: true, budget: "200.0" } },
      undefined,
    );
    expect(write?.kind === "create" && write.input.autoTrade).toEqual({ budgetUsd: "200" });
  });

  it("已开的 Routine 回读预算；编辑提交现值（服务端预算不变即不重新起算）", () => {
    const seed = { ...scheduleSeed, autoTrade: { budgetUsd: "500" } };
    const state = initRoutineForm(seed, "UTC");
    expect(state.autoTrade).toEqual({ enabled: true, budget: "500" });
    const write = buildRoutineWrite(state, seed);
    expect(write?.kind === "update" && write.patch.autoTrade).toEqual({ budgetUsd: "500" });
  });

  it("授权读不到（SIG-47）：编辑不提交自动下单，免得把执行环境里开着的授权按「关」关掉", () => {
    const seed = { ...scheduleSeed, autoTrade: null, autoTradeUnavailable: true };
    const state = initRoutineForm(seed, "UTC");
    const write = buildRoutineWrite(state, seed);
    expect(write?.kind === "update" && "autoTrade" in write.patch).toBe(false);
    const reachable = buildRoutineWrite(state, { ...seed, autoTradeUnavailable: false });
    expect(reachable?.kind === "update" && reachable.patch.autoTrade).toBeNull();
  });
});

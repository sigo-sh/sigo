import { describe, expect, it } from "vitest";

import type { ConditionTrigger } from "../../value-objects/routine/trigger";
import {
  minimumIntervalMin,
  routineBlocker,
  routineViewBlocker,
  violatesMinimumInterval,
} from "./routineActivation";

const ACTIVE = {
  enabled: true,
  modelAccess: "ok",
  ownerStatus: "active",
  access: "ok",
} as const;

const ACTIVATION = {
  modelAccess: "ok",
  ownerStatus: "active",
  access: "ok",
} as const;

describe("Routine 生效式", () => {
  it("四项全满足才生效", () => {
    expect(routineBlocker(ACTIVE)).toBeNull();
  });

  it("任一不满足给出第一条原因", () => {
    expect(routineBlocker({ ...ACTIVE, enabled: false })).toBe("disabled");
    expect(routineBlocker({ ...ACTIVE, modelAccess: "credential" })).toBe("credential");
    expect(routineBlocker({ ...ACTIVE, modelAccess: "allowance_exhausted" })).toBe(
      "allowance_exhausted",
    );
    expect(routineBlocker({ ...ACTIVE, modelAccess: "routine_allowance" })).toBe(
      "routine_allowance",
    );
    expect(routineBlocker({ ...ACTIVE, ownerStatus: "dormant" })).toBe("owner_inactive");
    expect(routineBlocker({ ...ACTIVE, access: "paused" })).toBe("paused");
    expect(routineBlocker({ ...ACTIVE, enabled: false, ownerStatus: "stopped" })).toBe("disabled");
  });

  it("RoutineView.blocker：关着恒 null；开着时现算、不重复 disabled", () => {
    expect(routineViewBlocker(true, ACTIVATION)).toBeNull();
    expect(routineViewBlocker(false, { ...ACTIVATION, modelAccess: "credential" })).toBeNull();
    expect(routineViewBlocker(true, { ...ACTIVATION, modelAccess: "credential" })).toBe(
      "credential",
    );
    expect(routineViewBlocker(true, { ...ACTIVATION, ownerStatus: "dormant" })).toBe(
      "owner_inactive",
    );
    expect(routineViewBlocker(true, { ...ACTIVATION, access: "paused" })).toBe("paused");
  });
});

describe("最小间隔", () => {
  const schedule = { type: "schedule", v: 1, time: "08:00", tz: "UTC" } as const;

  it("定时触发器天然 ≥ 日（含 DST 短一小时），远在 15 min 之上", () => {
    expect(minimumIntervalMin({ ...schedule, cadence: "daily" })).toBe(23 * 60);
    expect(minimumIntervalMin({ ...schedule, cadence: "weekly", weekday: 1 })).toBe(
      7 * 24 * 60 - 60,
    );
    expect(violatesMinimumInterval({ ...schedule, cadence: "weekdays" })).toBe(false);
  });

  it("条件触发器按检查间隔，确定性检查下限 5 min", () => {
    const condition: ConditionTrigger = {
      type: "condition",
      v: 1,
      intervalMin: 5,
      conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.8" }],
    };
    expect(minimumIntervalMin(condition)).toBe(5);
    expect(violatesMinimumInterval(condition)).toBe(false);
  });
});

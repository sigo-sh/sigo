import { describe, expect, it } from "vitest";

import type { Trigger } from "../../value-objects/routine/trigger";
import { checkSlotOffsetMs } from "./checkCadence";
import { nextTriggerAt } from "./nextTriggerAt";

const MIN = 60_000;

describe("nextTriggerAt", () => {
  it("定时触发器：按时区取下一个触发时刻", () => {
    const trigger = {
      type: "schedule",
      v: 1,
      cadence: "daily",
      time: "08:00",
      tz: "Asia/Shanghai",
    } as const;
    expect(nextTriggerAt(trigger, "user-a", new Date("2026-10-26T01:00:00Z"))).toEqual(
      new Date("2026-10-27T00:00:00Z"),
    );
  });

  it("条件触发器：取该所有者这一档的下一个检查节拍", () => {
    const trigger: Trigger = {
      type: "condition",
      v: 1,
      intervalMin: 15,
      conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.6" }],
    };
    const after = new Date("2026-10-26T10:00:00Z");
    const next = nextTriggerAt(trigger, "user-a", after)!;
    expect(next.getTime()).toBeGreaterThan(after.getTime());
    expect(next.getTime() - after.getTime()).toBeLessThanOrEqual(15 * MIN);
    expect((next.getTime() - checkSlotOffsetMs("user-a", 15)) % (15 * MIN)).toBe(0);
  });

  it("webhook 触发器（SIGLA-2439）：外部来件唤起，没有可预告的时刻", () => {
    expect(nextTriggerAt({ type: "webhook", v: 1 }, "user-a", new Date())).toBeNull();
  });
});

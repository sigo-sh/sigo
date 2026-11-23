import { describe, expect, it } from "vitest";

import { CreateRoutineRequestSchema, UpdateRoutineRequestSchema } from "./routineWire";

const TRIGGER = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" } as const;

// ADR-0370：Routine 不再结构化引用 skill，契约里出现 skillRefs 一律按未知字段拒（strictObject）。
describe("Routine 写契约不再接受 skill 引用（ADR-0370）", () => {
  it("建 Routine 带 skillRefs → 拒；不带 → 通过且结果没有该字段", () => {
    expect(
      CreateRoutineRequestSchema.safeParse({
        name: "Brief",
        task: "Summarize",
        trigger: TRIGGER,
        skillRefs: [],
      }).success,
    ).toBe(false);
    const parsed = CreateRoutineRequestSchema.parse({
      name: "Brief",
      task: "Summarize",
      trigger: TRIGGER,
    });
    expect(parsed).not.toHaveProperty("skillRefs");
    expect(parsed).not.toHaveProperty("skillRefsSource");
  });

  it("改 Routine 带 skillRefs → 拒；只改名字照常通过", () => {
    expect(UpdateRoutineRequestSchema.safeParse({ skillRefs: [] }).success).toBe(false);
    expect(UpdateRoutineRequestSchema.parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
  });
});

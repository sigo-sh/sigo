import { describe, expect, it } from "vitest";

import type { StructuredStrategyDefinition } from "./definition";
import { ruleNameOf } from "./ruleNames";

// 部署 Events 的「Rule alert」行用（2026-11-23 策略稿裁决 #11）：两组规则都找，没名字 / 找不到 / 纯代码为 null。
const definition = {
  rules: {
    entryExit: [{ id: "enter", name: "Buy the dip" }, { id: "unnamed" }],
    exitManagement: [{ id: "tighten", name: "Tighten after a big run" }],
  },
} as unknown as StructuredStrategyDefinition;

describe("ruleNameOf", () => {
  it("进出场与离场单管理两组都能找到", () => {
    expect(ruleNameOf(definition, "enter")).toBe("Buy the dip");
    expect(ruleNameOf(definition, "tighten")).toBe("Tighten after a big run");
  });

  it("没起名、找不到、纯代码版本：null", () => {
    expect(ruleNameOf(definition, "unnamed")).toBeNull();
    expect(ruleNameOf(definition, "gone")).toBeNull();
    expect(ruleNameOf(undefined, "enter")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import { exposureActiveTools, planToolExposure, toolTransportOf } from "./toolTransport";

const sorted = (set: ReadonlySet<string>) => [...set].sort();

describe("toolTransportOf（ADR-0294 §7）", () => {
  it("只有 Anthropic Messages 协议走原生延迟；其余协议（OpenAI spike 没实测）与自定义端点走 activeTools", () => {
    expect(toolTransportOf({ protocol: "anthropic-messages" })).toBe("anthropic_deferred");
    for (const protocol of ["openai-responses", "openrouter", "deepseek", "chat-completions"]) {
      expect(toolTransportOf({ protocol })).toBe("active_tools");
    }
    expect(toolTransportOf(null)).toBe("active_tools");
  });
});

describe("planToolExposure", () => {
  const base = {
    visible: ["core_a", "hl__a", "tool_search"],
    loadable: ["hl__a", "hl__b", "gcal__x"],
  };

  it("Run 开始时没加载：普通段 = 直出 + tool_search，其余可加载的全进延迟段；可执行 = 可见集", () => {
    const exposure = planToolExposure({
      ...base,
      visible: ["core_a", "tool_search"],
      loaded: new Set(),
      runStartLoaded: new Set(),
    });
    expect(sorted(exposure.eager)).toEqual(["core_a", "tool_search"]);
    expect(sorted(exposure.deferred)).toEqual(["gcal__x", "hl__a", "hl__b"]);
    expect(sorted(exposure.callable)).toEqual(["core_a", "tool_search"]);
  });

  it("Run 中途新加载的：可见可执行，但留在延迟段（普通段不变 = 前缀不变）", () => {
    const exposure = planToolExposure({
      ...base,
      loaded: new Set(["hl__a"]),
      runStartLoaded: new Set(),
    });
    expect(sorted(exposure.eager)).toEqual(["core_a", "tool_search"]);
    expect(exposure.deferred.has("hl__a")).toBe(true);
    expect(exposure.callable.has("hl__a")).toBe(true);
  });

  it("Run 开始时已加载的进普通段；中途被淘汰也留在普通段、本 Run 照样可执行", () => {
    const exposure = planToolExposure({
      ...base,
      visible: ["core_a", "tool_search"],
      loaded: new Set(),
      runStartLoaded: new Set(["hl__a"]),
    });
    expect(sorted(exposure.eager)).toEqual(["core_a", "hl__a", "tool_search"]);
    expect(exposure.deferred.has("hl__a")).toBe(false);
    expect(exposure.callable.has("hl__a")).toBe(true);
  });

  it("快照里的 tool 已不可加载（授予下调）：不再发", () => {
    const exposure = planToolExposure({
      ...base,
      visible: ["core_a", "tool_search"],
      loadable: ["hl__b"],
      loaded: new Set(),
      runStartLoaded: new Set(["hl__a"]),
    });
    expect(exposure.eager.has("hl__a")).toBe(false);
    expect(exposure.callable.has("hl__a")).toBe(false);
    expect(exposureActiveTools(exposure)).not.toContain("hl__a");
  });

  it("tool_search 不在可见集（本来源用不了）：延迟段为空，不会全延迟", () => {
    const exposure = planToolExposure({
      visible: ["core_a"],
      loadable: ["hl__a"],
      loaded: new Set(),
      runStartLoaded: new Set(),
    });
    expect(exposure.deferred.size).toBe(0);
  });

  it("activeTools = 各传输的并集", () => {
    const exposure = planToolExposure({
      ...base,
      loaded: new Set(["hl__a"]),
      runStartLoaded: new Set(),
    });
    expect(exposureActiveTools(exposure).sort()).toEqual([
      "core_a",
      "gcal__x",
      "hl__a",
      "hl__b",
      "tool_search",
    ]);
  });
});

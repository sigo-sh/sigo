import { describe, expect, it } from "vitest";

import { modelOriginOfProvider } from "@sigla/agent-tooling";

import { contextHasCustomOutput } from "./modelOrigin";

describe("modelOriginOfProvider", () => {
  it.each(["anthropic", "openai", "deepseek", "openrouter", "kimi", "glm"])(
    "%s 是预设",
    (provider) => {
      expect(modelOriginOfProvider(provider)).toBe("preset");
    },
  );

  it.each(["custom", "unknown", "", "constructor", "__proto__", "toString"])(
    "认不出的 provider %j 按自定义端点处理",
    (provider) => {
      expect(modelOriginOfProvider(provider)).toBe("custom");
    },
  );
});

describe("contextHasCustomOutput", () => {
  const customOutputs = new Set(["m-custom-reply"]);

  it("上下文里还有端点 Run 的回复 → true", () => {
    expect(contextHasCustomOutput(["m-user", "m-custom-reply", "m-next"], customOutputs)).toBe(
      true,
    );
  });

  it("端点的回复已不在上下文（被压缩 / 删掉）→ false", () => {
    expect(contextHasCustomOutput(["m-user", "m-next"], customOutputs)).toBe(false);
  });

  it("没有端点 Run → false", () => {
    expect(contextHasCustomOutput(["m-user"], new Set())).toBe(false);
  });
});

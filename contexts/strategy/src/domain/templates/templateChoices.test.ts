import { describe, expect, it } from "vitest";

import { pickableTemplates } from "./templateChoices";

describe("pickableTemplates", () => {
  it("选择区只留结构化模板，旧代码模板与更早服务端没有 kind 的条目分别隐藏 / 保留", () => {
    const templates = [
      { id: "rsi-reversion", kind: "code" },
      { id: "rsi-reversion-structured", kind: "structured" },
      { id: "legacy-without-kind" },
    ];
    expect(pickableTemplates(templates).map((template) => template.id)).toEqual([
      "rsi-reversion-structured",
      "legacy-without-kind",
    ]);
  });
});

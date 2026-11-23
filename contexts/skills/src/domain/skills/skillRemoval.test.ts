import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { removeSkillReadCopies, SKILL_REMOVED } from "./skillRemoval";

const readPart = (toolCallId: string, output: unknown) => ({
  type: "tool-read_skill" as const,
  toolCallId,
  state: "output-available" as const,
  input: { name: "morning-brief" },
  output,
});

const message = (parts: unknown[]): UIMessage => ({
  id: "m1",
  role: "assistant",
  parts: parts as UIMessage["parts"],
});

describe("removeSkillReadCopies（ADR-0307 §3.3）", () => {
  it("被删 skill 的 read_skill 正文与参考文件结果换成 [skill removed]，入参留着；别的 skill 与别的 part 不动", () => {
    const gone = new Set(["sk-gone"]);
    const result = removeSkillReadCopies(
      message([
        { type: "text", text: "Here is your brief." },
        readPart("c1", { skillId: "sk-gone", name: "morning-brief", version: 2, body: "SECRET" }),
        readPart("c2", {
          skillId: "sk-gone",
          name: "morning-brief",
          version: 2,
          path: "references/a.md",
          content: "REF",
        }),
        readPart("c3", { skillId: "sk-kept", name: "risk-check", version: 1, body: "KEEP" }),
      ]),
      gone,
    );
    expect(result?.removed).toBe(2);
    expect(result?.message.parts).toEqual([
      { type: "text", text: "Here is your brief." },
      { ...readPart("c1", SKILL_REMOVED) },
      { ...readPart("c2", SKILL_REMOVED) },
      readPart("c3", { skillId: "sk-kept", name: "risk-check", version: 1, body: "KEEP" }),
    ]);
  });

  it("没有被删 skill 的副本（query 结果、错误、已清理的占位、别的 skill）→ null", () => {
    expect(
      removeSkillReadCopies(
        message([
          readPart("c1", { skills: [{ name: "x", description: "y" }] }),
          readPart("c2", { error: "skill_not_found", message: "no" }),
          readPart("c3", '[Skill "x" (version 1) was read here. Call read_skill again to use it.]'),
          readPart("c4", { skillId: "sk-kept", name: "x", version: 1, body: "KEEP" }),
        ]),
        new Set(["sk-gone"]),
      ),
    ).toBeNull();
  });

  it("已换过占位再处理一次 → null（幂等）", () => {
    expect(
      removeSkillReadCopies(message([readPart("c1", SKILL_REMOVED)]), new Set(["sk-gone"])),
    ).toBeNull();
  });
});

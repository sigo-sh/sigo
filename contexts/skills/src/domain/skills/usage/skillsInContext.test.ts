import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { parseSkillsInContext, type LoadedSkillVersion } from "@sigla/agent-tooling";

import { clearedReadSkillOutput, READ_SKILL_TOOL } from "../../tools/readSkillTool";
import { skillImportTaintSource, skillTaintSource } from "../skillTaintSource";
import {
  projectedReadSkillRefs,
  skillsInContextAudit,
  skillsInContextOf,
  skillVersionRefOfTaint,
  taintSourcesWithSkills,
  untrustedSkillsInContext,
} from "./skillsInContext";

function loaded(
  skillId: string,
  version: number,
  trust: LoadedSkillVersion["trust"] = "trusted",
): LoadedSkillVersion {
  return { skillId, version, trust, origin: trust === "trusted" ? "owner_edit" : "import" };
}

function readMessage(id: string, output: unknown): UIMessage {
  return {
    id,
    role: "assistant",
    parts: [
      {
        type: `tool-${READ_SKILL_TOOL}`,
        toolCallId: `call-${id}`,
        state: "output-available",
        input: { name: "risk-check" },
        output,
      },
    ],
  } as UIMessage;
}

const BODY_OUTPUT = {
  skillId: "sk_a",
  name: "risk-check",
  version: 3,
  description: "d",
  body: "Check risk first.",
  references: [],
};

describe("skillsInContextOf（ADR-0307 §6.3）", () => {
  it("三种来源各自进入：本 Run 已加载、触发消息点名 / 预载、更早 Run 留在投影里的 read_skill", () => {
    expect(
      skillsInContextOf({ runLoaded: [loaded("sk_run", 1)], trigger: [], projectedReads: [] }),
    ).toEqual([loaded("sk_run", 1)]);
    expect(
      skillsInContextOf({ runLoaded: [], trigger: [loaded("sk_mention", 2)], projectedReads: [] }),
    ).toEqual([loaded("sk_mention", 2)]);
    expect(
      skillsInContextOf({
        runLoaded: [],
        trigger: [],
        projectedReads: [loaded("sk_earlier", 4, "untrusted")],
      }),
    ).toEqual([loaded("sk_earlier", 4, "untrusted")]);
  });

  it("并集按（skillId, version）去重、保序；同一 skill 不同版本各算一项", () => {
    expect(
      skillsInContextOf({
        runLoaded: [loaded("sk_a", 1)],
        trigger: [loaded("sk_a", 1), loaded("sk_b", 1)],
        projectedReads: [loaded("sk_a", 2), loaded("sk_b", 1)],
      }),
    ).toEqual([loaded("sk_a", 1), loaded("sk_b", 1), loaded("sk_a", 2)]);
  });

  it("本 Run 读过、正文已被清理水位换成占位的仍在（来自 Run 侧集合，不看投影）", () => {
    const cleared = readMessage("m1", clearedReadSkillOutput(BODY_OUTPUT));
    expect(projectedReadSkillRefs([cleared])).toEqual([]);
    expect(
      skillsInContextOf({
        runLoaded: [loaded("sk_a", 3)],
        trigger: [],
        projectedReads: [],
      }),
    ).toEqual([loaded("sk_a", 3)]);
  });
});

describe("projectedReadSkillRefs", () => {
  it("挂着正文 / 参考文件的 read_skill 结果算", () => {
    expect(
      projectedReadSkillRefs([
        readMessage("m1", BODY_OUTPUT),
        readMessage("m2", {
          skillId: "sk_b",
          name: "b",
          version: 1,
          path: "references/x.md",
          content: "x",
        }),
      ]),
    ).toEqual([
      { skillId: "sk_a", version: 3 },
      { skillId: "sk_b", version: 1 },
    ]);
  });

  it("被清理（占位串）、query 结果、错误、未完成的调用都不算", () => {
    expect(
      projectedReadSkillRefs([
        readMessage("m1", clearedReadSkillOutput(BODY_OUTPUT)),
        readMessage("m2", { skills: [{ name: "a", description: "d" }] }),
        readMessage("m3", { error: "skill_not_found", message: "x" }),
        {
          id: "m4",
          role: "assistant",
          parts: [
            {
              type: `tool-${READ_SKILL_TOOL}`,
              toolCallId: "c4",
              state: "input-available",
              input: { name: "a" },
            },
          ],
        } as UIMessage,
      ]),
    ).toEqual([]);
  });

  it("压缩后的不在：搬进归档的消息不在投影里，只剩热尾的读取", () => {
    const hotTail = [readMessage("m9", { ...BODY_OUTPUT, skillId: "sk_hot", version: 1 })];
    expect(projectedReadSkillRefs(hotTail)).toEqual([{ skillId: "sk_hot", version: 1 }]);
  });

  it("别的 tool 的结果即使形似也不算", () => {
    const message = {
      id: "m1",
      role: "assistant",
      parts: [
        {
          type: "tool-web_fetch",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: BODY_OUTPUT,
        },
      ],
    } as UIMessage;
    expect(projectedReadSkillRefs([message])).toEqual([]);
  });
});

describe("审计与解码", () => {
  it("审计只记 id + 版本 + 信任", () => {
    expect(skillsInContextAudit([loaded("sk_a", 2, "untrusted")])).toEqual([
      { skillId: "sk_a", version: 2, trust: "untrusted" },
    ]);
  });

  it("客户端解码跳过坏项，缺键为空", () => {
    expect(parseSkillsInContext(undefined)).toEqual([]);
    expect(parseSkillsInContext([loaded("sk_a", 1), { skillId: "x" }, "bad"])).toEqual([
      loaded("sk_a", 1),
    ]);
  });

  it("不可信项单独挑出", () => {
    expect(untrustedSkillsInContext([loaded("sk_a", 1), loaded("sk_b", 1, "untrusted")])).toEqual([
      loaded("sk_b", 1, "untrusted"),
    ]);
  });
});

describe("卡上的污染来源", () => {
  it("不可信在场 skill 并入污染来源列表，已在的不重复", () => {
    const web = { kind: "web", ref: "evil.com" } as const;
    expect(
      taintSourcesWithSkills(
        [web, skillTaintSource("sk_a", 1)],
        [loaded("sk_a", 1, "untrusted"), loaded("sk_b", 2, "untrusted"), loaded("sk_c", 1)],
      ),
    ).toEqual([web, skillTaintSource("sk_a", 1), skillTaintSource("sk_b", 2)]);
  });

  it("skill 来源的 ref 解出版本引用；别的种类 / 坏形状为 null", () => {
    expect(skillVersionRefOfTaint(skillTaintSource("sk_a", 12))).toEqual({
      skillId: "sk_a",
      version: 12,
    });
    expect(skillVersionRefOfTaint(skillImportTaintSource("paste", "ab"))).toBeNull();
    expect(skillVersionRefOfTaint({ kind: "skill", ref: "sk_a@0" })).toBeNull();
    expect(skillVersionRefOfTaint({ kind: "skill", ref: "@3" })).toBeNull();
  });
});

import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { MAX_SKILL_MENTIONS, type SkillRef } from "@sigla/agent-tooling";

import {
  parseSkillMentionIds,
  skillRefsOfMetadata,
  type SkillMentionContent,
} from "../../skills/usage/skillMention";
import { historyWithSkillMentions } from "./skillMentions";

function user(id: string, text: string, metadata?: unknown): UIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text }],
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const versions = new Map<string, SkillMentionContent>([
  ["s1:1", { name: "morning-brief", version: 1, body: "v1 body", trusted: true }],
  ["s1:2", { name: "morning-brief", version: 2, body: "v2 body", trusted: true }],
  ["s2:1", { name: "imported", version: 1, body: "do the thing", trusted: false }],
]);
const resolve = (ref: SkillRef): SkillMentionContent =>
  versions.get(`${ref.skillId}:${ref.version}`) ?? null;

describe("historyWithSkillMentions", () => {
  it("没有任何点名 → null", () => {
    expect(historyWithSkillMentions([user("u1", "hi")], resolve)).toBeNull();
  });

  it("点名正文挂在自己那条 user 消息后的独立 part，带固定英文提示；线程原文不动", () => {
    const original = user("u1", "做早报", { skillRefs: [{ skillId: "s1", version: 1 }] });
    const history = historyWithSkillMentions([original, user("u2", "plain")], resolve);
    expect(history?.[0]?.parts).toHaveLength(2);
    expect(history?.[1]?.parts).toHaveLength(1);
    const text = JSON.stringify(history?.[0]?.parts[1]);
    expect(text).toContain("The user explicitly asked you to use this skill for this message.");
    expect(text).toContain("v1 body");
    expect(original.parts).toHaveLength(1);
  });

  it("skill 出 v2 后，历史上点名 v1 的消息投影字节不变（缓存稳定）", () => {
    const message = user("u1", "做早报", { skillRefs: [{ skillId: "s1", version: 1 }] });
    const before = JSON.stringify(historyWithSkillMentions([message], resolve));
    // 库里 s1 现在是 v2：解析器照样按钉住的版本取
    expect(JSON.stringify(historyWithSkillMentions([message], resolve))).toBe(before);
    expect(before).toContain("v1 body");
    expect(before).not.toContain("v2 body");
  });

  it("版本不存在（被删 / 被裁剪）渲染 [skill removed]", () => {
    const message = user("u1", "x", {
      skillRefs: [
        { skillId: "s1", version: 1 },
        { skillId: "gone", version: 3 },
      ],
    });
    const text = JSON.stringify(historyWithSkillMentions([message], resolve)?.[0]?.parts[1]);
    expect(text).toContain("v1 body");
    expect(text).toContain("[skill removed]");
  });
});

describe("parseSkillMentionIds", () => {
  it("缺省 = 空；至多 3 个；重复 / 畸形整组拒绝", () => {
    expect(parseSkillMentionIds(undefined)).toEqual([]);
    expect(parseSkillMentionIds(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(MAX_SKILL_MENTIONS).toBe(3);
    expect(parseSkillMentionIds(["a", "b", "c", "d"])).toBeNull();
    expect(parseSkillMentionIds(["a", "a"])).toBeNull();
    expect(parseSkillMentionIds(["a b"])).toBeNull();
    expect(parseSkillMentionIds("a")).toBeNull();
  });
});

describe("skillRefsOfMetadata", () => {
  it("合法读出，坏了当没有", () => {
    expect(skillRefsOfMetadata({ skillRefs: [{ skillId: "s1", version: 2 }] })).toEqual([
      { skillId: "s1", version: 2 },
    ]);
    expect(skillRefsOfMetadata({ skillRefs: [{ skillId: "s1" }] })).toEqual([]);
    expect(skillRefsOfMetadata(undefined)).toEqual([]);
  });
});

describe("historyWithSkillMentions · 不可信与不可用（SIGLA-2486）", () => {
  it("不可信版本的正文用消息 id 作 nonce 包住；可信版本原样", () => {
    const history = historyWithSkillMentions(
      [
        user("msg-1", "go", {
          skillRefs: [
            { skillId: "s2", version: 1 },
            { skillId: "s1", version: 1 },
          ],
        }),
      ],
      resolve,
    );
    const text = (history?.[0]?.parts[1] as { text: string }).text;
    expect(text).toContain(
      '<<<untrusted_content id="msg-1">>>\ndo the thing\n<<<end_untrusted_content id="msg-1">>>',
    );
    expect(text).toContain("v1 body");
    expect(text).not.toContain('<<<untrusted_content id="msg-1">>>\nv1 body');
  });

  it("加载时扫描命中 → [skill unavailable]（不带原因）", () => {
    const history = historyWithSkillMentions(
      [user("u1", "go", { skillRefs: [{ skillId: "bad", version: 1 }] })],
      () => "unavailable",
    );
    expect((history?.[0]?.parts[1] as { text: string }).text).toBe("[skill unavailable]");
  });
});

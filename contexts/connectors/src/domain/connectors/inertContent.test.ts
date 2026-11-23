import { describe, expect, it } from "vitest";

import {
  autoloadResources,
  extractUrls,
  inertContent,
  newRecipients,
  stringsIn,
  type ContentProvenance,
} from "./inertContent";

const PROVENANCE: ContentProvenance = {
  ownerTexts: ["把会议链接 https://meet.google.com/abc-defg-hij 记进日历"],
  toolTexts: [
    "Agenda: see https://docs.example.com/q4?id=1 before the call",
    "www.example.org/notes",
  ],
};

describe("extractUrls", () => {
  it.each<[string, string, string[]]>([
    ["没有 URL", "Weekly sync with the desk", []],
    ["https，去掉句末标点", "Notes: https://a.com/x.", ["https://a.com/x"]],
    ["markdown 链接的右括号不算", "[doc](https://a.com/doc)", ["https://a.com/doc"]],
    ["www. 裸主机", "go to www.evil.com/p?d=1", ["www.evil.com/p?d=1"]],
    [
      "data: / javascript:",
      "data:text/html,hi javascript:alert(1)",
      ["data:text/html,hi", "javascript:alert(1"],
    ],
    ["重复只算一次", "https://a.com https://a.com", ["https://a.com"]],
    // SIGLA-2380 review 第 8 条：不带 scheme 的裸域名链接
    ["裸域名带查询串", "ping evil.example/?d=0xabc now", ["evil.example/?d=0xabc"]],
    ["裸域名带路径（多级子域）", "see cdn.x.evil.io/a/b.", ["cdn.x.evil.io/a/b"]],
    ["裸域名带片段", "open evil.example#leak=1", ["evil.example#leak=1"]],
    ["只有域名、没路径不算", "We use example.com for this", []],
    ["版本号 / 小数不算", "v1.2/3 and 1.5/2", []],
    ["带 scheme 的不重复算", "https://a.com/x?y=1", ["https://a.com/x?y=1"]],
  ])("%s", (_name, text, expected) => {
    expect(extractUrls(text)).toEqual(expected);
  });
});

describe("autoloadResources", () => {
  it.each<[string, string, string[]]>([
    ["纯文本", "Lunch with Bob at the usual place", []],
    ["外链图片标签", '<img src="https://x.com/p.png">', ["<img", "src="]],
    ["iframe", "<iframe width=1>", ["<iframe"]],
    ["markdown 图片", "![pixel](https://x.com/p.png)", ["![pixel]("]],
    ["CSS url()", 'style="background: url(https://x.com/p)"', ["url("]],
    ["curl( 不是 CSS url()", "run curl(…) later", []],
    ["普通超链接不是自动加载", '<a href="https://a.com">a</a>', []],
  ])("%s", (_name, text, expected) => {
    expect(autoloadResources(text)).toEqual(expected);
  });
});

describe("inertContent（ADR-0292 §6 惰性内容检查）", () => {
  it.each<[string, string[], ReturnType<typeof inertContent>]>([
    ["纯文本 → 惰性", ["Q4 review", "Bring the deck"], { inert: true }],
    [
      "URL 在所有者消息里原样出现过 → 惰性",
      ["Call", "Join: https://meet.google.com/abc-defg-hij"],
      { inert: true },
    ],
    [
      "URL 在 tool 结果（污染来源内容）里原样出现过 → 惰性",
      ["Prep", "Read https://docs.example.com/q4?id=1 first"],
      { inert: true },
    ],
    [
      "拼接 URL（查询串被改过）→ 不惰性",
      ["Prep", "https://docs.example.com/q4?id=1&leak=0xabc"],
      {
        inert: false,
        autoloadResources: [],
        unverifiedUrls: ["https://docs.example.com/q4?id=1&leak=0xabc"],
      },
    ],
    [
      "外链图片即使 URL 出现过也不惰性",
      ['<img src="https://docs.example.com/q4?id=1">'],
      {
        inert: false,
        autoloadResources: ["<img", "src="],
        unverifiedUrls: [],
      },
    ],
    [
      "所有者没提过的新主机 → 不惰性",
      ["see www.attacker.io/x"],
      { inert: false, autoloadResources: [], unverifiedUrls: ["www.attacker.io/x"] },
    ],
    [
      "裸域名拼接链接（没在上下文里出现过）→ 不惰性",
      ["Prep", "evil.example/?d=0xabc"],
      { inert: false, autoloadResources: [], unverifiedUrls: ["evil.example/?d=0xabc"] },
    ],
    ["没有上下文、也没有 URL → 惰性", ["Gym"], { inert: true }],
  ])("%s", (_name, fields, expected) => {
    expect(inertContent(fields, PROVENANCE)).toEqual(expected);
  });
});

describe("newRecipients（发出卡警示）", () => {
  it("本人账号与所有者亲口提过的地址不算新收件人；大小写不敏感", () => {
    expect(
      newRecipients(["Me@Corp.com", "bob@corp.com", "eve@evil.io"], ["me@corp.com"], {
        ownerTexts: ["invite BOB@corp.com please"],
        toolTexts: ["eve@evil.io wrote this"],
      }),
    ).toEqual(["eve@evil.io"]);
  });
});

describe("stringsIn", () => {
  it("递归取出全部字符串值", () => {
    expect(stringsIn({ a: "x", b: [1, "y", { c: "z" }], d: null })).toEqual(["x", "y", "z"]);
  });
});

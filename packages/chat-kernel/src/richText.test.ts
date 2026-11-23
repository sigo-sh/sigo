import { describe, expect, it } from "vitest";

import type { Entity } from "./entity";
import { plainTextOf, richTextEntitiesOf, richTextFromPlain } from "./richText";

describe("richTextFromPlain", () => {
  it("没有 entity：单段落单文字节点；空串 → 空", () => {
    expect(richTextFromPlain("gm\nwagmi")).toEqual([
      { kind: "paragraph", inlines: [{ kind: "text", text: "gm\nwagmi" }] },
    ]);
    expect(richTextFromPlain("")).toEqual([]);
  });

  it("按 UTF-16 偏移切出 entity，前后文字保留（含 emoji 代理对）", () => {
    const text = "👋 @alice see https://a.io/x $BTC";
    const entities: Entity[] = [
      { kind: "link", start: 14, end: 28, href: "https://a.io/x" },
      { kind: "mention", start: 3, end: 9, target: { kind: "user", id: "u1" } },
      { kind: "cashtag", start: 29, end: 33, symbol: "BTC" },
    ];
    const [block] = richTextFromPlain(text, entities);
    expect(block).toEqual({
      kind: "paragraph",
      inlines: [
        { kind: "text", text: "👋 " },
        { kind: "entity", text: "@alice", entity: entities[1] },
        { kind: "text", text: " see " },
        { kind: "entity", text: "https://a.io/x", entity: entities[0] },
        { kind: "text", text: " " },
        { kind: "entity", text: "$BTC", entity: entities[2] },
      ],
    });
  });

  it("越界 / 空区间 / 重叠 / 非 http(s) 链接整条丢掉，那段退回文字", () => {
    const text = "click javascript:alert(1) now";
    const rich = richTextFromPlain(text, [
      { kind: "link", start: 6, end: 25, href: "javascript:alert(1)" },
      { kind: "mention", start: 0, end: 5, target: { kind: "all" } },
      { kind: "mention", start: 3, end: 8, target: { kind: "all" } },
      { kind: "cashtag", start: 26, end: 99, symbol: "X" },
      { kind: "cashtag", start: 4, end: 4, symbol: "X" },
    ]);
    expect(rich).toEqual([
      {
        kind: "paragraph",
        inlines: [
          {
            kind: "entity",
            text: "click",
            entity: { kind: "mention", start: 0, end: 5, target: { kind: "all" } },
          },
          { kind: "text", text: " javascript:alert(1) now" },
        ],
      },
    ]);
  });

  it("plainTextOf 拼回原文", () => {
    const text = "hi @bob https://x.io";
    const rich = richTextFromPlain(text, [
      { kind: "link", start: 8, end: 20, href: "https://x.io" },
    ]);
    expect(plainTextOf(rich)).toBe(text);
  });

  it("richTextEntitiesOf 取回全部 entity（编辑时回填输入框，SIG-255）", () => {
    const entities: Entity[] = [
      { kind: "mention", start: 3, end: 9, target: { kind: "user", id: "u1" } },
      { kind: "cashtag", start: 14, end: 18, symbol: "BTC" },
    ];
    const rich = richTextFromPlain("hi @alice see $BTC", entities);
    expect(richTextEntitiesOf(rich)).toEqual(entities);
  });
});

// 聊天正文受限 markdown 解析器（ADR-0211 / ADR-0365 §7，SIG-247 从 bot 迁入）：白名单语法、字面退化、全函数、
// AST 无 URL 字段，以及流式中未闭合 `**` 的临时补全。
import { describe, expect, it } from "vitest";

import { completeStreamingMarkdown, parseChatMarkdown } from "./markdown";
import type { RichBlock } from "./richText";

const text = (value: string) => ({ kind: "text", text: value }) as const;
const bold = (value: string) => ({ kind: "bold", text: value }) as const;
const paragraph = (...inlines: ReturnType<typeof text | typeof bold>[]): RichBlock => ({
  kind: "paragraph",
  inlines,
});

describe("parseChatMarkdown · 白名单语法", () => {
  it("空串 / 空白 → 无块；每个非空行各成一段", () => {
    expect(parseChatMarkdown("")).toEqual([]);
    expect(parseChatMarkdown(" \n\n  ")).toEqual([]);
    expect(parseChatMarkdown("a\n\nb\nc")).toEqual([
      paragraph(text("a")),
      paragraph(text("b")),
      paragraph(text("c")),
    ]);
  });

  it("粗体：行内 **…**", () => {
    expect(parseChatMarkdown("BTC **up** 3% and **ETH** flat")).toEqual([
      paragraph(text("BTC "), bold("up"), text(" 3% and "), bold("ETH"), text(" flat")),
    ]);
  });

  it("标题：# / ## / ### 同一档，#### 保持字面", () => {
    expect(parseChatMarkdown("# A\n## B\n### **C**\n#### D")).toEqual([
      { kind: "heading", inlines: [text("A")] },
      { kind: "heading", inlines: [text("B")] },
      { kind: "heading", inlines: [bold("C")] },
      paragraph(text("#### D")),
    ]);
  });

  it("无序列表：- 与 * 前缀，连续项合并，缩进折成一级", () => {
    expect(parseChatMarkdown("- a\n* **b**\n    - c")).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          { marker: null, inlines: [text("a")] },
          { marker: null, inlines: [bold("b")] },
          { marker: null, inlines: [text("c")] },
        ],
      },
    ]);
  });

  it("有序列表：显示按原文数字，不重编号", () => {
    expect(parseChatMarkdown("3. x\n7. y")).toEqual([
      {
        kind: "list",
        ordered: true,
        items: [
          { marker: "3", inlines: [text("x")] },
          { marker: "7", inlines: [text("y")] },
        ],
      },
    ]);
  });

  it("有序 / 无序相邻 → 两个列表；列表被段落隔开 → 两个列表", () => {
    const blocks = parseChatMarkdown("- a\n1. b\n- c");
    expect(blocks.map((b) => b.kind)).toEqual(["list", "list", "list"]);
  });

  it("表格：表头 + 分隔行 + 数据行，对齐记号、行内粗体、列数对齐", () => {
    expect(
      parseChatMarkdown("| Coin | Px | Chg |\n|:--|:-:|--:|\n| BTC | 1 | **+3%** |\n| ETH | 2 |"),
    ).toEqual([
      {
        kind: "table",
        align: ["left", "center", "right"],
        header: [[text("Coin")], [text("Px")], [text("Chg")]],
        rows: [
          [[text("BTC")], [text("1")], [bold("+3%")]],
          [[text("ETH")], [text("2")], []],
        ],
      },
    ]);
  });

  it("表格无首尾竖线也成立；多余单元格被截断；\\| 是字面竖线", () => {
    expect(parseChatMarkdown("a | b\n--- | ---\n1 | 2 | 3\nx\\|y | z")).toEqual([
      {
        kind: "table",
        align: ["none", "none"],
        header: [[text("a")], [text("b")]],
        rows: [
          [[text("1")], [text("2")]],
          [[text("x|y")], [text("z")]],
        ],
      },
    ]);
  });

  it("表格在无竖线行处结束，后续行照常解析", () => {
    const blocks = parseChatMarkdown("|a|\n|-|\n|1|\nafter");
    expect(blocks.map((b) => b.kind)).toEqual(["table", "paragraph"]);
  });
});

describe("parseChatMarkdown · 流式中间态退化为字面", () => {
  it("未闭合 ** / 空 **** 保持字面", () => {
    expect(parseChatMarkdown("a **b")).toEqual([paragraph(text("a **b"))]);
    expect(parseChatMarkdown("a **** b")).toEqual([paragraph(text("a **** b"))]);
    expect(parseChatMarkdown("**a** **b")).toEqual([paragraph(bold("a"), text(" **b"))]);
  });

  it("只有表头没有分隔行 → 字面段落；分隔行列数不符 → 字面", () => {
    expect(parseChatMarkdown("| a | b |")).toEqual([paragraph(text("| a | b |"))]);
    expect(parseChatMarkdown("| a | b |\n|---|")).toEqual([
      paragraph(text("| a | b |")),
      paragraph(text("|---|")),
    ]);
  });
});

describe("parseChatMarkdown · 流式补全（ADR-0365 §7）", () => {
  it("未闭合 ** 在流式中临时补全；结束后按原文重解析", () => {
    expect(parseChatMarkdown("hello **wor", { streaming: true })).toEqual([
      paragraph(text("hello "), bold("wor")),
    ]);
    // 结束后（不补全）回到字面，等下一个 chunk 闭合
    expect(parseChatMarkdown("hello **wor")).toEqual([paragraph(text("hello **wor"))]);
  });

  it("已闭合 / 空粗体不补：补全只在奇数次 ** 时发生", () => {
    expect(completeStreamingMarkdown("a **b**")).toBe("a **b**");
    expect(completeStreamingMarkdown("a **b")).toBe("a **b**");
    expect(completeStreamingMarkdown("a **** b")).toBe("a **** b");
    expect(completeStreamingMarkdown("a **b** **c")).toBe("a **b** **c**");
  });
});

describe("parseChatMarkdown · 不支持的语法原样输出", () => {
  const literal = (input: string) => [paragraph(text(input))];

  it.each([
    "[官网](https://evil.example)",
    "![a](https://evil.example/p.png)",
    '<a href="https://evil.example">x</a>',
    '<img src="https://evil.example/p.png">',
    "<https://evil.example>",
    "```",
    "`code`",
    "*italic* and _it_ and ~~del~~",
    "> quote",
    "---",
    "- [ ] task",
  ])("%s", (input) => {
    const blocks = parseChatMarkdown(input);
    // 任务列表 `- [ ] x` 属于无序列表语法本身，正文保持字面
    if (input.startsWith("- ")) {
      expect(blocks).toEqual([
        { kind: "list", ordered: false, items: [{ marker: null, inlines: [text("[ ] task")] }] },
      ]);
    } else {
      expect(blocks).toEqual(literal(input));
    }
  });

  it("水平线 * * * / - - - 保持字面，不当列表", () => {
    expect(parseChatMarkdown("* * *\n- - -")).toEqual([
      paragraph(text("* * *")),
      paragraph(text("- - -")),
    ]);
  });

  it("代码围栏内的行保持字面，不再按 markdown 解析；围栏外照常", () => {
    expect(parseChatMarkdown("```\n- x\n**y**\n```\n- z")).toEqual([
      paragraph(text("```")),
      paragraph(text("- x")),
      paragraph(text("**y**")),
      paragraph(text("```")),
      { kind: "list", ordered: false, items: [{ marker: null, inlines: [text("z")] }] },
    ]);
  });

  it("链接里夹粗体：只剥粗体，其余字面", () => {
    expect(parseChatMarkdown("[**a**](u)")).toEqual([
      paragraph(text("["), bold("a"), text("](u)")),
    ]);
  });
});

describe("parseChatMarkdown · 类型与全函数", () => {
  it("AST 任一节点都没有 url / src / href 字段", () => {
    const blocks = parseChatMarkdown(
      "# h\n**b** [t](u) ![a](u)\n- x\n1. y\n| a |\n|---|\n| [t](u) |",
    );
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
          keys.add(key);
          walk(child);
        }
      }
    };
    walk(blocks);
    for (const forbidden of ["url", "src", "href", "link", "image"]) {
      expect(keys.has(forbidden)).toBe(false);
    }
  });

  it("任意字符串输入不抛（模糊）", () => {
    const alphabet = [
      "*",
      "**",
      "|",
      "-",
      ":",
      "#",
      " ",
      "\n",
      "\\",
      "1",
      ".",
      "a",
      "[",
      "]",
      "(",
      ")",
      "<",
      "`",
      "\r",
      "\t",
    ];
    let seed = 1;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let i = 0; i < 3000; i++) {
      const length = next() % 40;
      let input = "";
      for (let j = 0; j < length; j++) input += alphabet[next() % alphabet.length];
      expect(() => parseChatMarkdown(input)).not.toThrow();
      expect(() => parseChatMarkdown(input, { streaming: true })).not.toThrow();
    }
    expect(() => parseChatMarkdown("x".repeat(100_000))).not.toThrow();
    expect(() => parseChatMarkdown("\u0000\ud800" + "*".repeat(999))).not.toThrow();
  });
});

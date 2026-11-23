// Telegram 渲染（SIGLA-2469，ADR-0306 §9 / ADR-0211）：受限 markdown → 纯文本 + MessageEntity[]，不拼 parse_mode；按段切分不切断 entity；
// 链接只认本条回答 tool 结果里出现过的 URL。
import { describe, expect, it } from "vitest";

import type { TelegramEntity } from "@sigla/connectors/server";

import { renderTelegramMarkdown, splitTelegramText, type TelegramText } from "./telegramRender";

const NONE: ReadonlySet<string> = new Set();

/** entity 覆盖的原文（断言用：比对 offset / length 指向的字）。 */
function covered(rendered: TelegramText, type: TelegramEntity["type"]): string[] {
  return rendered.entities
    .filter((entity) => entity.type === type)
    .map((entity) => rendered.text.slice(entity.offset, entity.offset + entity.length));
}

describe("renderTelegramMarkdown", () => {
  it("粗体 → bold entity，星号去掉", () => {
    const rendered = renderTelegramMarkdown("BTC is **up 3%** today", NONE);
    expect(rendered.text).toBe("BTC is up 3% today");
    expect(rendered.entities).toEqual([{ type: "bold", offset: 7, length: 5 }]);
  });

  it("标题 → 整行 bold，# 去掉；段落之间空一行", () => {
    const rendered = renderTelegramMarkdown("## Summary\n\nAll good.", NONE);
    expect(rendered.text).toBe("Summary\n\nAll good.");
    expect(covered(rendered, "bold")).toEqual(["Summary"]);
  });

  it("无序 / 有序列表 → 圆点与原文数字，行内粗体仍是 entity", () => {
    const rendered = renderTelegramMarkdown(
      "- **BTC** long\n- ETH flat\n\n3. first\n4. second",
      NONE,
    );
    expect(rendered.text).toBe("• BTC long\n• ETH flat\n\n3. first\n4. second");
    expect(covered(rendered, "bold")).toEqual(["BTC"]);
  });

  it("管道表 → 等宽对齐的 pre 块（Telegram 没有表格）", () => {
    const rendered = renderTelegramMarkdown(
      "| Coin | Px |\n|---|--:|\n| BTC | 97000 |\n| **ETH** | 3100 |",
      NONE,
    );
    expect(rendered.text).toBe("Coin |    Px\nBTC  | 97000\nETH  |  3100");
    expect(rendered.entities).toEqual([{ type: "pre", offset: 0, length: rendered.text.length }]);
  });

  it("offset / length 按 UTF-16 code unit 计（emoji 占 2）", () => {
    const rendered = renderTelegramMarkdown("🚀 **moon**", NONE);
    expect(rendered.entities).toEqual([{ type: "bold", offset: 3, length: 4 }]);
  });

  it("tool 结果里出现过的 URL → url entity；没出现过的 URL 与裸域名 → code（不可点），链接语法不剥壳", () => {
    const allowed = new Set(["https://news.example.com/btc"]);
    const rendered = renderTelegramMarkdown(
      "Source https://news.example.com/btc. Also [click](https://evil.example/x) or evil.example/login",
      allowed,
    );
    expect(rendered.text).toBe(
      "Source https://news.example.com/btc. Also [click](https://evil.example/x) or evil.example/login",
    );
    expect(covered(rendered, "url")).toEqual(["https://news.example.com/btc"]);
    expect(covered(rendered, "code")).toEqual(["https://evil.example/x", "evil.example/login"]);
    expect(rendered.entities.some((entity) => "url" in entity && entity.url !== undefined)).toBe(
      false,
    );
  });

  it("粗体里的未放行 URL：粗体在 code 两侧断开（bold 不能包 code）", () => {
    const rendered = renderTelegramMarkdown("**see https://evil.example now**", NONE);
    expect(rendered.text).toBe("see https://evil.example now");
    expect(covered(rendered, "bold")).toEqual(["see ", " now"]);
    expect(covered(rendered, "code")).toEqual(["https://evil.example"]);
  });

  it("代码围栏保持字面（ADR-0211 不支持），围栏里的空行不打断围栏", () => {
    const rendered = renderTelegramMarkdown("```\n# not a heading\n\n**x**\n```", NONE);
    expect(rendered.text).toBe("```\n# not a heading\n**x**\n```");
    expect(rendered.entities).toEqual([]);
  });
});

describe("splitTelegramText", () => {
  it("不超上限 → 原样一段", () => {
    const rendered = renderTelegramMarkdown("short **one**", NONE);
    expect(splitTelegramText(rendered, 4096)).toEqual([rendered]);
  });

  it("超上限按段落切，entity 不被切断、offset 改成段内坐标", () => {
    const paragraph = (word: string) => `${word} ${"x".repeat(30)} **${word}-bold** end`;
    const source = [paragraph("one"), paragraph("two"), paragraph("three")].join("\n\n");
    const rendered = renderTelegramMarkdown(source, NONE);
    const parts = splitTelegramText(rendered, 60);
    expect(parts.map((part) => part.text)).toEqual([
      `one ${"x".repeat(30)} one-bold end`,
      `two ${"x".repeat(30)} two-bold end`,
      `three ${"x".repeat(30)} three-bold end`,
    ]);
    expect(parts.map((part) => covered(part, "bold"))).toEqual([
      ["one-bold"],
      ["two-bold"],
      ["three-bold"],
    ]);
    for (const part of parts) expect(part.text.length).toBeLessThanOrEqual(60);
  });

  it("切点落在 entity 中间时往前找空白，宁可短一点也不切断", () => {
    const rendered = renderTelegramMarkdown(`aaaa **bbbb cccc dddd** eeee`, NONE);
    const parts = splitTelegramText(rendered, 15);
    expect(parts.map((part) => part.text)).toEqual(["aaaa", "bbbb cccc dddd", "eeee"]);
    expect(covered(parts[1]!, "bold")).toEqual(["bbbb cccc dddd"]);
  });

  it("单个 entity 本身超上限（大表）只能硬切：两段各带半截 entity", () => {
    const rendered: TelegramText = {
      text: "y".repeat(30),
      entities: [{ type: "pre", offset: 0, length: 30 }],
    };
    const parts = splitTelegramText(rendered, 20);
    expect(parts.map((part) => part.text.length)).toEqual([20, 10]);
    expect(parts.map((part) => part.entities)).toEqual([
      [{ type: "pre", offset: 0, length: 20 }],
      [{ type: "pre", offset: 0, length: 10 }],
    ]);
  });
});

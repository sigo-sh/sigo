import { describe, expect, it } from "vitest";

import { alignEarlierHistory } from "./earlier-history.ts";

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => `line ${from + index}`);

describe("更早历史按内容与本地历史对齐", () => {
  it("取本地最旧一行之前的部分", () => {
    // core：line 0..59；本地历史从 line 40 起，加屏幕共 20 行。
    const text = `${numbered(0, 60).join("\n")}\n`;
    expect(alignEarlierHistory(text, numbered(40, 46), 20)).toEqual({
      lines: numbered(0, 40),
      aligned: true,
    });
  });

  it("读的那一刻又有新输出：锚往前挪，切出的部分不重复也不缺", () => {
    // 本地看到的是 line 40..59；core 读时已经到 line 69（多了 10 行新输出），读的窗口整体往后移。
    const text = numbered(15, 70).join("\n");
    expect(alignEarlierHistory(text, numbered(40, 46), 20)).toEqual({
      lines: numbered(15, 40),
      aligned: true,
    });
  });

  it("相同内容出现多处时取离估计位置最近的一处；行尾空白与 CRLF 不影响", () => {
    const repeated = ["$ make", "ok", "", "$ make", "ok", "", "$ make", "ok"];
    const text = `${repeated.join("   \r\n")}\r\n`;
    // 本地历史 + 屏幕 = 2 行，锚是最后的「$ make / ok」。
    expect(alignEarlierHistory(text, ["$ make  ", "ok"], 2)).toEqual({
      lines: repeated.slice(0, 6),
      aligned: true,
    });
  });

  it("找不到本地最旧的行、或锚全是空白时，如实标为未对齐并给出全部文本", () => {
    expect(alignEarlierHistory("a\nb\n", ["zzz"], 1)).toEqual({
      lines: ["a", "b"],
      aligned: false,
    });
    expect(alignEarlierHistory("a\n\nb", ["", "  "], 1)).toEqual({
      lines: ["a", "", "b"],
      aligned: false,
    });
  });
});

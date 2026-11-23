import { describe, expect, it } from "vitest";

import {
  clampComposerCaret,
  composerApplyText,
  composerDiff,
  composerEntitiesOf,
  composerInsertEntity,
  composerSegments,
  composerTriggerAt,
  EMPTY_COMPOSER_DOC,
  trimComposerDoc,
  type ComposerDoc,
  type ComposerEntityCandidate,
  type ComposerTrigger,
} from "./composer";
import type { Entity } from "./entity";

const mention = (start: number, end: number, id = "u1"): Entity => ({
  kind: "mention",
  start,
  end,
  target: { kind: "user", id },
});

const textOf = (doc: ComposerDoc) => doc.text;
const rangesOf = (doc: ComposerDoc) =>
  doc.entities.map((entity) => [entity.start, entity.end] as const);

describe("composerDiff", () => {
  it("插入 / 删除 / 替换各得到一段编辑区间", () => {
    expect(composerDiff("hi", "hi there")).toEqual({
      start: 2,
      removed: 0,
      inserted: " there",
    });
    expect(composerDiff("hi there", "hi")).toEqual({ start: 2, removed: 6, inserted: "" });
    expect(composerDiff("hi there", "hi you")).toEqual({ start: 3, removed: 5, inserted: "you" });
  });

  it("重复字符用 caretHint 封顶公共前缀", () => {
    // 没有提示时公共前缀会越过真实插入点
    expect(composerDiff("aa", "aaa")).toEqual({ start: 2, removed: 0, inserted: "a" });
    // 提示在中间插入：编辑点回到 1
    expect(composerDiff("aa", "aaa", 1)).toEqual({ start: 1, removed: 0, inserted: "a" });
  });

  it("提示按旧文本长度截断；非法提示忽略", () => {
    expect(clampComposerCaret(99, 3)).toBe(3);
    expect(clampComposerCaret(-4, 3)).toBe(0);
    expect(clampComposerCaret(Number.NaN, 3)).toBeUndefined();
    expect(composerDiff("ab", "xb", 99)).toEqual({ start: 0, removed: 1, inserted: "x" });
  });
});

describe("composerApplyText", () => {
  it("实体前插入 → 平移；实体后插入 → 不动", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    expect(rangesOf(composerApplyText(doc, "hi! @Alice", 4).doc)).toEqual([[4, 10]]);
    expect(rangesOf(composerApplyText(doc, "hi @Alice there", 11).doc)).toEqual([[3, 9]]);
  });

  it("正好在实体头 / 尾插入不吞进实体", () => {
    const doc: ComposerDoc = { text: "@Alice hi", entities: [mention(0, 6)] };
    expect(rangesOf(composerApplyText(doc, "x@Alice hi", 0).doc)).toEqual([[1, 7]]);
    expect(rangesOf(composerApplyText(doc, "@AliceX hi", 6).doc)).toEqual([[0, 6]]);
  });

  it("实体尾退格一次删掉整个实体，并推一次光标", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    const result = composerApplyText(doc, "hi @Alic", 9);
    expect(textOf(result.doc)).toBe("hi ");
    expect(result.doc.entities).toEqual([]);
    expect(result.selection).toEqual({ start: 3, end: 3 });
    expect(result.rewritten).toBe(true);
  });

  it("整块删除后面的实体跟着平移（多实体）", () => {
    const doc: ComposerDoc = {
      text: "@Alice $BTC $ETH",
      entities: [
        mention(0, 6),
        { kind: "cashtag", start: 7, end: 11, symbol: "BTC" },
        { kind: "cashtag", start: 12, end: 16, symbol: "ETH" },
      ],
    };
    const result = composerApplyText(doc, "@Alice $BT $ETH", 11);
    expect(textOf(result.doc)).toBe("@Alice  $ETH");
    expect(rangesOf(result.doc)).toEqual([
      [0, 6],
      [8, 12],
    ]);
    expect(result.selection).toEqual({ start: 7, end: 7 });
  });

  it("实体内部编辑 degrade：实体消失，文字留着，不要求回写", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    const result = composerApplyText(doc, "hi @Alicxe", 10);
    expect(result.doc).toEqual({ text: "hi @Alicxe", entities: [] });
    expect(result.selection).toBeNull();
    expect(result.rewritten).toBe(false);
  });

  it("删除实体中间一段也 degrade，不整块删", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    const result = composerApplyText(doc, "hi @Ace", 9);
    expect(textOf(result.doc)).toBe("hi @Ace");
    expect(result.doc.entities).toEqual([]);
    expect(result.rewritten).toBe(false);
  });

  it("实体前退格只删普通文字，实体继续平移", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    expect(rangesOf(composerApplyText(doc, "h @Alice", 3).doc)).toEqual([[2, 8]]);
  });

  it("删空 / 相同文本是空操作", () => {
    const doc: ComposerDoc = { text: "hi", entities: [mention(0, 2)] };
    expect(composerApplyText(doc, "hi")).toEqual({
      doc,
      selection: null,
      rewritten: false,
    });
    expect(composerApplyText(doc, "").doc).toEqual({ text: "", entities: [] });
  });
});

describe("中文 IME 组字（marked text）", () => {
  // FINDINGS §4：组字期间每次按键都是「光标附近一段文字被替换」，实体只按区间平移；
  // 我们只在「实体尾纯删除」时回写，组字路径不该产生 rewritten。
  it("实体后组字：拼音逐键增长、上屏替换，区间不动且从不回写", () => {
    let doc: ComposerDoc = { text: "hi @Alice ", entities: [mention(3, 9)] };
    for (const text of ["hi @Alice z", "hi @Alice zh", "hi @Alice zhong wen", "hi @Alice 中文"]) {
      const result = composerApplyText(doc, text, text.length);
      expect(result.rewritten).toBe(false);
      expect(rangesOf(result.doc)).toEqual([[3, 9]]);
      doc = result.doc;
    }
    expect(textOf(doc)).toBe("hi @Alice 中文");
  });

  it("实体前组字：区间跟着拼音长度平移，上屏后按汉字长度落位", () => {
    let doc: ComposerDoc = { text: "@Alice hi", entities: [mention(0, 6)] };
    for (const [text, expected] of [
      ["n@Alice hi", [1, 7]],
      ["ni@Alice hi", [2, 8]],
      ["你@Alice hi", [1, 7]],
    ] as const) {
      const result = composerApplyText(doc, text, 0);
      expect(result.rewritten).toBe(false);
      expect(rangesOf(result.doc)).toEqual([expected]);
      doc = result.doc;
    }
  });

  it("组字中退格：拼音缩短，实体区间回转，不触发整块删除", () => {
    const doc: ComposerDoc = {
      text: "zhong w@Alice hi",
      entities: [mention(7, 13)],
    };
    const result = composerApplyText(doc, "zhong @Alice hi", 1);
    expect(result.rewritten).toBe(false);
    expect(rangesOf(result.doc)).toEqual([[6, 12]]);
  });

  it("组字取消后按字母提交：实体位置正确", () => {
    const doc: ComposerDoc = { text: "ni@Alice", entities: [mention(2, 8)] };
    const result = composerApplyText(doc, "ni@Alice", 2);
    expect(result.doc).toEqual(doc);
  });
});

describe("composerTriggerAt", () => {
  const empty = EMPTY_COMPOSER_DOC;

  it("行首 / 空白后的 @ $ / 触发出查询串", () => {
    expect(composerTriggerAt({ text: "@al", entities: [] }, 3)).toEqual({
      char: "@",
      start: 0,
      query: "al",
    });
    expect(composerTriggerAt({ text: "hi @al", entities: [] }, 6)).toEqual({
      char: "@",
      start: 3,
      query: "al",
    });
    expect(composerTriggerAt({ text: "buy $BT", entities: [] }, 7)).toEqual({
      char: "$",
      start: 4,
      query: "BT",
    });
    expect(composerTriggerAt({ text: "\n/sum", entities: [] }, 5)).toEqual({
      char: "/",
      start: 1,
      query: "sum",
    });
    expect(composerTriggerAt(empty, 0)).toBeNull();
  });

  it("刚打出触发符就是空查询；中间有空白 / 非行首不触发", () => {
    expect(composerTriggerAt({ text: "hi @", entities: [] }, 4)).toEqual({
      char: "@",
      start: 3,
      query: "",
    });
    expect(composerTriggerAt({ text: "hi @al ice", entities: [] }, 10)).toBeNull();
    expect(composerTriggerAt({ text: "mail@x", entities: [] }, 7)).toBeNull();
    expect(composerTriggerAt({ text: "https://a.io", entities: [] }, 13)).toBeNull();
  });

  it("连写触发符 / 选中一段 / 实体内部不触发", () => {
    expect(composerTriggerAt({ text: "@@al", entities: [] }, 4)).toBeNull();
    expect(composerTriggerAt({ text: "hi @al", entities: [] }, { start: 3, end: 6 })).toBeNull();
    const doc: ComposerDoc = { text: "@Alice", entities: [mention(0, 6)] };
    expect(composerTriggerAt(doc, 3)).toBeNull();
  });
});

describe("composerInsertEntity", () => {
  const triggerAt = (doc: ComposerDoc, caret: number): ComposerTrigger => {
    const trigger = composerTriggerAt(doc, caret);
    if (trigger === null) throw new Error("no trigger");
    return trigger;
  };

  it("把 @查询 换成候选文本 + 空格，光标落在空格后", () => {
    const doc: ComposerDoc = { text: "hi @al", entities: [] };
    const result = composerInsertEntity(doc, triggerAt(doc, 6), 6, {
      kind: "mention",
      text: "@Alice",
      ref: "u1",
    });
    expect(result.doc.text).toBe("hi @Alice ");
    expect(result.doc.entities).toEqual([mention(3, 9)]);
    expect(result.selection).toEqual({ start: 10, end: 10 });
  });

  it("在开头插入 $ 币种：后面的实体整体右移", () => {
    const doc: ComposerDoc = { text: "hi @Alice", entities: [mention(3, 9)] };
    const trigger: ComposerTrigger = { char: "$", start: 0, query: "" };
    const result = composerInsertEntity(doc, trigger, 0, {
      kind: "cashtag",
      text: "$ETH",
      ref: "ETH",
    });
    expect(result.doc.text).toBe("$ETH hi @Alice");
    expect(rangesOf(result.doc)).toEqual([
      [0, 4],
      [8, 14],
    ]);
    expect(result.doc.entities[0]).toEqual({
      kind: "cashtag",
      start: 0,
      end: 4,
      symbol: "ETH",
    });
  });

  it("@all 与技能实体；技能可以带钉住版本", () => {
    const doc: ComposerDoc = { text: "@al", entities: [] };
    const all = composerInsertEntity(doc, triggerAt(doc, 3), 3, {
      kind: "mention",
      text: "@all",
      ref: "all",
      mentionKind: "all",
    });
    expect(all.doc.entities[0]).toEqual({
      kind: "mention",
      start: 0,
      end: 4,
      target: { kind: "all" },
    });

    const skillDoc: ComposerDoc = { text: "do /sum", entities: [] };
    const skill = composerInsertEntity(skillDoc, triggerAt(skillDoc, 7), 7, {
      kind: "skill",
      text: "/summarize",
      ref: "s1",
      skillVersion: 3,
    });
    expect(skill.doc.entities[0]).toEqual({
      kind: "skill",
      start: 3,
      end: 13,
      skillId: "s1",
      version: 3,
    });
  });

  it("候选与触发符不匹配直接报错（不产生半截 entity）", () => {
    const doc: ComposerDoc = { text: "@al", entities: [] };
    const candidate: ComposerEntityCandidate = { kind: "cashtag", text: "$BTC", ref: "BTC" };
    expect(() => composerInsertEntity(doc, triggerAt(doc, 3), 3, candidate)).toThrow();
  });
});

describe("渲染与发送", () => {
  it("segments 按实体切段（emoji 代理对按 UTF-16）", () => {
    const doc: ComposerDoc = {
      text: "@Bob🚀 hi $BTC",
      entities: [mention(0, 6, "u3"), { kind: "cashtag", start: 10, end: 14, symbol: "BTC" }],
    };
    expect(composerSegments(doc)).toEqual([
      { text: "@Bob🚀", entity: doc.entities[0] },
      { text: " hi ", entity: null },
      { text: "$BTC", entity: doc.entities[1] },
    ]);
  });

  it("越界 / 重叠的实体在发送时被丢掉", () => {
    const doc: ComposerDoc = {
      text: "hi there",
      entities: [mention(0, 2), mention(1, 4), { kind: "cashtag", start: 5, end: 99, symbol: "X" }],
    };
    expect(composerEntitiesOf(doc)).toEqual([mention(0, 2)]);
  });

  it("发送前 trim：entity 区间一起平移，被裁掉的不留", () => {
    const doc: ComposerDoc = {
      text: "  hi @Alice $BTC  ",
      entities: [mention(5, 11), { kind: "cashtag", start: 12, end: 16, symbol: "BTC" }],
    };
    expect(trimComposerDoc(doc)).toEqual({
      text: "hi @Alice $BTC",
      entities: [
        { kind: "mention", start: 3, end: 9, target: { kind: "user", id: "u1" } },
        { kind: "cashtag", start: 10, end: 14, symbol: "BTC" },
      ],
    });
  });
});

import { describe, expect, it } from "vitest";

import {
  RECALL_MAX_PARTS,
  RECALL_PART_CHARS,
  recallDocumentsOf,
  recallMatchQuery,
  recallTextOf,
  runLabelsOf,
  segmentForRecall,
  toolInputsOf,
} from "./threadRecall";

describe("segmentForRecall", () => {
  it("CJK 逐字补空格，拉丁 / 数字保持整词；全角 NFKC 归一", () => {
    expect(segmentForRecall("杠杆不超过5x").split(/\s+/).filter(Boolean)).toEqual([
      "杠",
      "杆",
      "不",
      "超",
      "过",
      "5x",
    ]);
    expect(segmentForRecall("５ｘ ETH")).toBe("5x ETH");
  });
});

describe("recallMatchQuery", () => {
  it("每个关键词一个短语，OR 连接；FTS 语法字符当分隔符", () => {
    expect(recallMatchQuery(["强平", "5x"])).toBe('"强 平" OR "5x"');
    expect(recallMatchQuery(['a"b OR c*'])).toBe('"a b OR c"');
  });

  it("全是分隔符 → null", () => {
    expect(recallMatchQuery(["  ", "。！"])).toBeNull();
    expect(recallMatchQuery([])).toBeNull();
  });
});

describe("recallTextOf", () => {
  it("只收 text part：tool 输出、推理不进", () => {
    expect(
      recallTextOf({
        role: "assistant",
        parts: [
          { type: "text", text: "先查一下" },
          { type: "tool-hl__get_positions", input: {}, output: { coin: "ETH", szi: "强平价" } },
          { type: "reasoning", text: "思考" },
          { type: "text", text: "已经看过了" },
        ],
      }),
    ).toBe("先查一下\n已经看过了");
  });

  it("Routine 输入消息、system、空正文 → null", () => {
    expect(
      recallTextOf({
        role: "user",
        parts: [{ type: "text", text: "早报" }],
        metadata: { source: "routine" },
      }),
    ).toBeNull();
    expect(recallTextOf({ role: "system", parts: [{ type: "text", text: "x" }] })).toBeNull();
    expect(recallTextOf({ role: "assistant", parts: [{ type: "step-start" }] })).toBeNull();
  });
});

describe("runLabelsOf", () => {
  it("递归收 coin / coins / oid / newOid；oid 存十进制串", () => {
    expect(
      runLabelsOf([
        { orders: [{ coin: "BTC", oid: 11 }, { coin: "xyz:TSLA" }] },
        { coins: ["ETH", 3], targets: [{ status: "modified", newOid: "12" }] },
        { oid: -1, coin: "" },
      ]),
    ).toEqual({ coins: ["BTC", "xyz:TSLA", "ETH"], oids: ["11", "12"] });
  });
});

describe("toolInputsOf", () => {
  it("只取 tool part 的 input，不取 output", () => {
    expect(
      toolInputsOf({
        role: "assistant",
        parts: [
          { type: "text", text: "x" },
          { type: "tool-hl__place_order", input: { coin: "SOL" }, output: { oid: 99 } },
          { type: "dynamic-tool", toolName: "t", input: { oid: 5 } },
        ],
      }),
    ).toEqual([{ coin: "SOL" }, { oid: 5 }]);
  });
});

describe("recallDocumentsOf", () => {
  it("短正文一段；长正文按空白断段、每段不超上限、词不被劈开，最多 RECALL_MAX_PARTS 段", () => {
    expect(recallDocumentsOf("强平")).toEqual([" 强  平 "]);
    const long = "lorem ".repeat(RECALL_PART_CHARS / 2);
    const parts = recallDocumentsOf(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= RECALL_PART_CHARS)).toBe(true);
    expect(parts.join("").trim()).toBe(long.trim());
    expect(parts.flatMap((part) => part.trim().split(/\s+/)).every((w) => w === "lorem")).toBe(
      true,
    );
    expect(recallDocumentsOf("x ".repeat(RECALL_PART_CHARS * RECALL_MAX_PARTS))).toHaveLength(
      RECALL_MAX_PARTS,
    );
  });
});

describe("点名 skill 不进线程回读索引（SIGLA-2483，ADR-0307 §4.4）", () => {
  it("点名只在 metadata.skillRefs 里（正文只存在于模型投影）：索引正文 = 用户原话", () => {
    expect(
      recallTextOf({
        role: "user",
        parts: [{ type: "text", text: "做早报" }],
        metadata: { skillRefs: [{ skillId: "s1", version: 2 }] },
      }),
    ).toBe("做早报");
  });
});

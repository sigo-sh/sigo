import { describe, expect, it } from "vitest";

import {
  diffInsertedChunk,
  isEditAcceptable,
  isInsertedChunkAcceptable,
  sanitizeNumberInput,
} from "./number-input";

describe("isInsertedChunkAcceptable —— 插入块整块校验（SIGLA-1096）", () => {
  it.each(["0.5", "1,000", "12", ".5", "1.", ""])(
    "标准十进制（容忍千分位逗号）放行：%j",
    (chunk) => {
      expect(isInsertedChunkAcceptable(chunk)).toBe(true);
    },
  );

  it.each(["0.5abc", "12abc", "  5", "-5", "1e3", "1.2.3", "$5"])(
    "夹杂非数字整块拒收：%j",
    (chunk) => {
      expect(isInsertedChunkAcceptable(chunk)).toBe(false);
    },
  );

  it("allowNegative 只放行前导负号", () => {
    expect(isInsertedChunkAcceptable("-5", { allowNegative: true })).toBe(true);
    expect(isInsertedChunkAcceptable("5-", { allowNegative: true })).toBe(false);
  });

  it("allowDecimal: false 时小数点本身也整块拒收（TWAP 时长等整数字段，SIGLA-1314）", () => {
    expect(isInsertedChunkAcceptable("12", { allowDecimal: false })).toBe(true);
    expect(isInsertedChunkAcceptable("1.5", { allowDecimal: false })).toBe(false);
    expect(isInsertedChunkAcceptable("12abc", { allowDecimal: false })).toBe(false);
  });
});

describe("sanitizeNumberInput —— allowDecimal: false 逐键清洗", () => {
  it.each([
    ["1.5", "15"],
    ["1.", "1"],
    [".5", "5"],
    ["12", "12"],
  ])("去掉小数点：%j → %j", (raw, expected) => {
    expect(sanitizeNumberInput(raw, { allowDecimal: false })).toBe(expected);
  });
});

describe("sanitizeNumberInput —— maxDecimals 截断（不舍入，SIGLA-1372）", () => {
  it.each([
    ["0.000000001", "0.00000000"],
    ["1.123456789", "1.12345678"],
    ["0.5", "0.5"],
    ["5", "5"],
    [".", "."],
  ])("maxDecimals=8 时 %j → %j", (raw, expected) => {
    expect(sanitizeNumberInput(raw, { allowDecimal: true, maxDecimals: 8 })).toBe(expected);
  });

  it("未设 maxDecimals 时不截断", () => {
    expect(sanitizeNumberInput("1.123456789", { allowDecimal: true })).toBe("1.123456789");
  });
});

describe("diffInsertedChunk —— 新旧值去公共前后缀得插入块", () => {
  it.each([
    ["", "0.5abc", "0.5abc"],
    ["12", "1abc2", "abc"],
    ["1.5", "1.25", "2"],
    ["123", "13", ""],
    ["123", "9", "9"],
  ])("%j → %j 插入 %j", (previous, next, chunk) => {
    expect(diffInsertedChunk(previous, next)).toBe(chunk);
  });
});

describe("isEditAcceptable —— 多字符插入整块闸，与触发方式无关", () => {
  it.each(["0.5abc", "12abc", "  5"])("无 inputType（RN / 程序化）多字符插入 %j 拒收", (next) => {
    expect(isEditAcceptable("", next)).toBe(false);
  });

  it.each(["insertFromPaste", "insertFromDrop", "insertReplacementText"])(
    "%s 带 data 时按 data 整块校验",
    (inputType) => {
      expect(isEditAcceptable("", "0.5abc", {}, { inputType, data: "0.5abc" })).toBe(false);
      expect(isEditAcceptable("", "1,000", {}, { inputType, data: "1,000" })).toBe(true);
    },
  );

  it("insertText 多字符（CDP / execCommand）同样整块校验", () => {
    expect(isEditAcceptable("", "12abc", {}, { inputType: "insertText", data: "12abc" })).toBe(
      false,
    );
  });

  it("粘贴类 inputType 即使 diff 只剩单字符也走整块闸（「1|1」粘贴 a1）", () => {
    expect(isEditAcceptable("11", "1a11", {}, { inputType: "insertFromPaste", data: null })).toBe(
      false,
    );
  });

  it("单字符键入恒放行，交给逐键清洗（abc / 1e3 / -1 维持现状）", () => {
    expect(isEditAcceptable("", "a", {}, { inputType: "insertText", data: "a" })).toBe(true);
    expect(isEditAcceptable("1", "1e", {}, { inputType: "insertText", data: "e" })).toBe(true);
    expect(isEditAcceptable("", "-")).toBe(true);
  });

  it("删除 / 等长替换不算插入", () => {
    expect(
      isEditAcceptable("123", "12", {}, { inputType: "deleteContentBackward", data: null }),
    ).toBe(true);
  });

  it("allowDecimal: false 时粘贴合法十进制（含小数点）仍整块拒收（TWAP，SIGLA-1314）", () => {
    expect(
      isEditAcceptable(
        "",
        "1.5",
        { allowDecimal: false },
        { inputType: "insertFromPaste", data: "1.5" },
      ),
    ).toBe(false);
    expect(
      isEditAcceptable(
        "",
        "12",
        { allowDecimal: false },
        { inputType: "insertFromPaste", data: "12" },
      ),
    ).toBe(true);
  });
});

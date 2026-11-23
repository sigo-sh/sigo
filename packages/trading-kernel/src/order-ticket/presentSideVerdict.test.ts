import { describe, expect, it } from "vitest";

import { presentSideVerdict, type IssueRules } from "./presentSideVerdict";

type Code = "missingSize" | "missingPrice" | "invalidPrice" | "tooLarge" | "noQuote" | "busy";
type Field = "price" | "size";

const RULES: IssueRules<Code, Field> = {
  missingSize: { field: "size", revealOnAttempt: true, disposition: "attemptable" },
  missingPrice: { field: "price", revealOnAttempt: true, disposition: "attemptable" },
  invalidPrice: { field: "price", revealOnAttempt: false, disposition: "attemptable" },
  tooLarge: { field: "size", revealOnAttempt: false, disposition: "attemptable", remedy: "lower" },
  noQuote: { field: "form", revealOnAttempt: false, disposition: "unavailable" },
  busy: { field: "form", revealOnAttempt: false, disposition: "attemptable" },
};

describe("presentSideVerdict", () => {
  it("没有问题 ⇒ ready、无原因、无反馈、无尝试结果", () => {
    const presentation = presentSideVerdict({
      raised: [],
      rules: RULES,
      attempted: false,
      emptyRequired: [],
    });
    expect(presentation).toEqual({
      button: "ready",
      reason: null,
      feedback: new Map(),
      formFeedback: [],
      attempt: null,
    });
  });

  it("空必填尝试前不进 feedback，尝试后进入；非空非法输入立刻反馈", () => {
    const input = {
      raised: [{ code: "missingSize" as const }, { code: "invalidPrice" as const }],
      rules: RULES,
      emptyRequired: ["size" as const],
    };
    const before = presentSideVerdict({ ...input, attempted: false });
    expect([...before.feedback.keys()]).toEqual(["price"]);
    const after = presentSideVerdict({ ...input, attempted: true });
    expect(after.feedback.get("size")).toEqual({ code: "missingSize", field: "size" });
    expect(after.feedback.get("price")).toEqual({ code: "invalidPrice", field: "price" });
  });

  it("落在空必填字段上的非 revealOnAttempt 问题同样等尝试后再亮", () => {
    const input = { raised: [{ code: "invalidPrice" as const }], rules: RULES };
    expect(
      presentSideVerdict({ ...input, attempted: false, emptyRequired: ["price"] }).feedback.size,
    ).toBe(0);
    expect(
      presentSideVerdict({ ...input, attempted: true, emptyRequired: ["price"] }).feedback.size,
    ).toBe(1);
  });

  it("同一字段多条问题只取优先级最高的那条", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "invalidPrice" }, { code: "missingPrice" }],
      rules: RULES,
      attempted: true,
      emptyRequired: [],
    });
    expect(presentation.feedback.get("price")?.code).toBe("invalidPrice");
  });

  it("主原因 = 首条问题，并带上元数据里的 remedy 与 params", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "tooLarge", params: { max: "1" } }, { code: "invalidPrice" }],
      rules: RULES,
      attempted: false,
      emptyRequired: [],
    });
    expect(presentation.reason).toEqual({
      code: "tooLarge",
      field: "size",
      remedy: "lower",
      params: { max: "1" },
    });
    expect(presentation.button).toBe("attemptable");
  });

  it("问题可覆写元数据的字段（同一 code 落在可聚焦的更细字段上）", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "invalidPrice", field: "size" }],
      rules: RULES,
      attempted: false,
      emptyRequired: [],
    });
    expect(presentation.reason?.field).toBe("size");
    expect(presentation.feedback.has("size")).toBe(true);
  });

  it("任一 unavailable 问题 ⇒ 按钮 unavailable", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "missingSize" }, { code: "noQuote" }],
      rules: RULES,
      attempted: false,
      emptyRequired: ["size"],
    });
    expect(presentation.button).toBe("unavailable");
    expect(presentation.reason?.code).toBe("noQuote");
  });

  it("表单级问题进 formFeedback，不进 feedback", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "busy" }],
      rules: RULES,
      attempted: false,
      emptyRequired: [],
    });
    expect(presentation.feedback.size).toBe(0);
    expect(presentation.formFeedback).toEqual([{ code: "busy", field: "form" }]);
  });

  it("尝试结果：focus = 视觉顺序第一个空必填，issue 取该字段的问题", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "missingSize" }, { code: "missingPrice" }],
      rules: RULES,
      attempted: false,
      emptyRequired: ["price", "size"],
    });
    expect(presentation.reason?.code).toBe("missingSize");
    expect(presentation.attempt).toEqual({
      focus: "price",
      issue: { code: "missingPrice", field: "price" },
    });
  });

  it("尝试结果：空必填字段没有自己的问题时 issue 回落主原因", () => {
    const presentation = presentSideVerdict({
      raised: [{ code: "tooLarge" }],
      rules: RULES,
      attempted: false,
      emptyRequired: ["price"],
    });
    expect(presentation.attempt).toEqual({ focus: "price", issue: presentation.reason });
  });

  it("尝试结果：无空必填时 focus 落主原因字段（表单级即 form）", () => {
    expect(
      presentSideVerdict({
        raised: [{ code: "invalidPrice" }, { code: "tooLarge" }],
        rules: RULES,
        attempted: false,
        emptyRequired: [],
      }).attempt?.focus,
    ).toBe("price");
    expect(
      presentSideVerdict({
        raised: [{ code: "busy" }],
        rules: RULES,
        attempted: false,
        emptyRequired: [],
      }).attempt?.focus,
    ).toBe("form");
  });
});

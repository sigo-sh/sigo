import { describe, expect, it } from "vitest";

import { interpretHlOrderStatus, readHlOrderStatuses } from "./orderStatus";

describe("interpretHlOrderStatus", () => {
  it.each([
    ["缺腿", undefined, { kind: "empty" }],
    ["null", null, { kind: "empty" }],
    ["空串", "", { kind: "empty" }],
    ["resting", { resting: { oid: 77 } }, { kind: "resting", oid: 77 }],
    [
      "filled",
      { filled: { oid: 78, totalSz: "1", avgPx: "2" } },
      { kind: "filled", oid: 78, totalSz: "1", avgPx: "2" },
    ],
    ["error", { error: "Insufficient margin" }, { kind: "error", message: "Insufficient margin" }],
    ["success", "success", { kind: "acknowledged", status: "success", documented: true }],
    [
      "waitingForFill",
      "waitingForFill",
      { kind: "acknowledged", status: "waitingForFill", documented: true },
    ],
    [
      "waitingForTrigger",
      "waitingForTrigger",
      { kind: "acknowledged", status: "waitingForTrigger", documented: true },
    ],
    ["未知字符串", "later", { kind: "acknowledged", status: "later", documented: false }],
  ] as const)("%s", (_name, wire, expected) => {
    expect(interpretHlOrderStatus(wire)).toEqual(expected);
  });

  it.each([
    ["resting 缺 oid", { resting: {} }],
    ["resting oid 非数", { resting: { oid: "77" } }],
    ["filled 缺 avgPx", { filled: { oid: 1, totalSz: "1" } }],
    ["error 非字符串", { error: 42 }],
    ["无已知键", {}],
    ["数字", 1],
  ])("形状不符 → malformed：%s", (_name, wire) => {
    expect(interpretHlOrderStatus(wire)).toEqual({ kind: "malformed", raw: wire });
  });

  it("resting 形状坏但带 error 原句 → 按 error 解读", () => {
    expect(interpretHlOrderStatus({ resting: {}, error: "x" })).toEqual({
      kind: "error",
      message: "x",
    });
  });
});

describe("readHlOrderStatuses", () => {
  it("读出逐腿 statuses", () => {
    const statuses = [{ resting: { oid: 1 } }, { error: "x" }];
    expect(readHlOrderStatuses({ status: "ok", response: { data: { statuses } } })).toBe(statuses);
  });

  it.each([
    ["非对象", "err"],
    ["无 response", { status: "err" }],
    ["response 是字符串", { status: "err", response: "Bad request" }],
    ["data 非对象", { response: { data: "x" } }],
    ["statuses 非数组", { response: { data: { statuses: {} } } }],
  ])("形状不符 → undefined：%s", (_name, body) => {
    expect(readHlOrderStatuses(body)).toBeUndefined();
  });
});

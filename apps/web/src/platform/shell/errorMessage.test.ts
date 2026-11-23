import { describe, expect, it } from "vitest";

import { getErrorCode, getErrorMessage, hasErrorMessage } from "./errorMessage";

describe("getErrorMessage", () => {
  it("Error 实例取 .message", () => {
    expect(getErrorMessage(new Error("boom"))).toBe("boom");
  });

  it("普通对象取 .message，再退 .msg", () => {
    expect(getErrorMessage({ message: "m1" })).toBe("m1");
    expect(getErrorMessage({ msg: "m2" })).toBe("m2");
    // message 优先于 msg
    expect(getErrorMessage({ message: "m1", msg: "m2" })).toBe("m1");
  });

  it("message/msg 非 string 时回退", () => {
    expect(getErrorMessage({ message: 123 }, "fb")).toBe("fb");
    expect(getErrorMessage({ msg: null }, "fb")).toBe("fb");
  });

  it("非对象 / null / undefined 回退（默认空串）", () => {
    expect(getErrorMessage("str")).toBe("");
    expect(getErrorMessage(null)).toBe("");
    expect(getErrorMessage(undefined)).toBe("");
    expect(getErrorMessage(42, "fb")).toBe("fb");
  });
});

describe("getErrorCode", () => {
  it("对象含 string code 时取出，否则 undefined", () => {
    expect(getErrorCode({ code: "E_NET" })).toBe("E_NET");
    expect(getErrorCode({ code: 500 })).toBeUndefined(); // 非 string
    expect(getErrorCode({})).toBeUndefined();
    expect(getErrorCode(null)).toBeUndefined();
    expect(getErrorCode("str")).toBeUndefined();
  });
});

describe("hasErrorMessage", () => {
  it("按提取后的 message 严格相等判定", () => {
    expect(hasErrorMessage(new Error("boom"), "boom")).toBe(true);
    expect(hasErrorMessage({ msg: "boom" }, "boom")).toBe(true);
    expect(hasErrorMessage(new Error("boom"), "other")).toBe(false);
    expect(hasErrorMessage(null, "")).toBe(true); // null → "" === ""
  });
});

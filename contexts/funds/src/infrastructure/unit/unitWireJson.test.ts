import { describe, expect, it } from "vitest";

import { parseJsonWithDecimalStrings, readWireString } from "./unitWireJson";

describe("parseJsonWithDecimalStrings", () => {
  it("把数字字面量逐字保成字符串——裸 JSON.parse 会先丢精度", () => {
    const text = '{"fee":0.10000000000000000555,"units":900719925474099123}';

    expect(parseJsonWithDecimalStrings(text)).toEqual({
      fee: "0.10000000000000000555",
      units: "900719925474099123",
    });
    // 对照组：裸解析确实丢了
    expect(String((JSON.parse(text) as { units: number }).units)).not.toBe("900719925474099123");
  });

  it("负数 / 指数 / 数组元素同样保留", () => {
    expect(parseJsonWithDecimalStrings('{"a":-1.5,"b":[1e-9,2],"c":true,"d":null}')).toEqual({
      a: "-1.5",
      b: ["1e-9", "2"],
      c: true,
      d: null,
    });
  });

  it("字符串里的数字与转义引号不受影响", () => {
    expect(parseJsonWithDecimalStrings('{"eta":"3m","q":"a\\"1.5\\"b"}')).toEqual({
      eta: "3m",
      q: 'a"1.5"b',
    });
  });

  it("非法 JSON 照旧抛错，不静默产出半个对象", () => {
    expect(() => parseJsonWithDecimalStrings("{oops")).toThrow();
  });
});

describe("readWireString", () => {
  it("非字符串字段一律读成 null（fail closed）", () => {
    expect(readWireString({ a: "x" }, "a")).toBe("x");
    expect(readWireString({ a: 1 }, "a")).toBeNull();
    expect(readWireString({}, "a")).toBeNull();
  });
});

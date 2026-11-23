import { describe, expect, it } from "vitest";

import { fromBase64Url, fromCanonicalBase64Url, toBase64Url } from "./base64url";

describe("base64url（RFC 4648 §5，无填充）", () => {
  it("编码与 Node Buffer 的 base64url 一致，且能解回原字节", () => {
    const bytes = Uint8Array.from([0xfb, 0xff, 0xbf, 0x00, 0x01, 0x3e, 0x3f]);
    const text = toBase64Url(bytes);
    expect(text).toBe(Buffer.from(bytes).toString("base64url"));
    expect(text).not.toMatch(/[+/=]/);
    expect(Array.from(fromBase64Url(text))).toEqual(Array.from(bytes));
  });

  it("规范解码：规范编码照常解出字节", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const text = toBase64Url(bytes);
    expect(Array.from(fromCanonicalBase64Url(text)!)).toEqual(Array.from(bytes));
  });

  it("规范解码：末字符填充位非零的同义写法 → null（宽松解码会接受它）", () => {
    const text = toBase64Url(new Uint8Array(32)); // 43 字符，末字符 'A'
    const alias = `${text.slice(0, -1)}B`; // 低 2 位填充置 1，宽松解码出同样的 32 字节
    expect(Array.from(fromBase64Url(alias))).toEqual(Array.from(new Uint8Array(32)));
    expect(fromCanonicalBase64Url(alias)).toBeNull();
  });

  it("规范解码：非字母表字符 / 带填充 → null，不抛", () => {
    expect(fromCanonicalBase64Url("ab+/")).toBeNull();
    expect(fromCanonicalBase64Url("YQ==")).toBeNull();
    expect(fromCanonicalBase64Url("a")).toBeNull();
  });
});

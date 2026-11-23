import { describe, expect, it } from "vitest";

import { utf8ByteLength } from "./scriptLimits";

// 脚本与 state 的 64 KB 按 UTF-8 字节算（SIGLA-1870）；沙箱里没有 TextEncoder，自己数。期望值是各字符的 UTF-8 编码长度。
describe("utf8ByteLength", () => {
  it.each([
    ["", 0],
    ["abc", 3],
    ["é", 2],
    ["超卖线", 9],
    ["📈", 4],
    ["a📈é", 7],
    // 落单的高位代理（不成对）按 3 字节算，与 TextEncoder 换成 U+FFFD 的长度一致。
    ["\ud83d", 3],
  ])("%j → %i 字节", (text, bytes) => {
    expect(utf8ByteLength(text)).toBe(bytes);
    expect(new TextEncoder().encode(text).length).toBe(bytes);
  });
});

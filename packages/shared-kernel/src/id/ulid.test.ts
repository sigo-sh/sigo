/**
 * newUlid / isUlid / createUlidFactory：形态 / 字符集 / 时间段编码 / 单调 / 唯一性（SIGLA-1931 AC）。
 * 本文件在 node 池跑；同一组形态断言在 workerd（apps/server integration）与 RN（apps/mobile vitest）各跑一次。
 */
import { describe, expect, it } from "vitest";

import { createUlidFactory, isUlid, newUlid } from "./ulid";

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]+$/;

/** 把 10 位 base32 时间段还原成毫秒，用来对拍编码（测试侧独立实现，不复用生产代码）。 */
function decodeTime(ulid: string): number {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let ms = 0;
  for (const ch of ulid.slice(0, 10)) ms = ms * 32 + alphabet.indexOf(ch);
  return ms;
}

describe("newUlid", () => {
  it("26 字符、Crockford base32 大写、首位 ≤ 7", () => {
    const id = newUlid();
    expect(id).toHaveLength(26);
    expect(id).toMatch(CROCKFORD);
    expect(id).not.toMatch(/[ILOU]/);
    expect(isUlid(id)).toBe(true);
  });

  it("前 10 位编码生成时刻的 Unix 毫秒", () => {
    const before = Date.now();
    const id = newUlid();
    const after = Date.now();
    const encoded = decodeTime(id);
    expect(encoded).toBeGreaterThanOrEqual(before);
    expect(encoded).toBeLessThanOrEqual(after);
  });

  it("10 万次无重复且严格递增（同毫秒内靠随机段 +1）", () => {
    const seen = new Set<string>();
    let prev = "";
    for (let i = 0; i < 100_000; i++) {
      const id = newUlid();
      expect(id > prev).toBe(true);
      prev = id;
      seen.add(id);
    }
    expect(seen.size).toBe(100_000);
  });
});

describe("createUlidFactory（可注入时钟 / 随机源）", () => {
  it("同一毫秒：随机段末位 +1，时间段不变", () => {
    const next = createUlidFactory({ now: () => 1_700_000_000_000, fillRandom: (b) => b.fill(0) });
    const a = next();
    const b = next();
    expect(a.slice(0, 10)).toBe(b.slice(0, 10));
    expect(a.slice(10)).toBe("0000000000000000");
    expect(b.slice(10)).toBe("0000000000000001");
  });

  it("随机段进位：末位 Z 回 0、前一位 +1", () => {
    // 只把最后两字节置满（16 bit）：末 3 个 5-bit 数位为 Z，多出的 1 bit 落在第 13 位 → "…1ZZZ"。
    const next = createUlidFactory({
      now: () => 1_700_000_000_000,
      fillRandom: (b) => {
        b.fill(0);
        b[8] = 0xff;
        b[9] = 0xff;
      },
    });
    const a = next();
    const b = next();
    expect(a.slice(10)).toBe("0000000000001ZZZ");
    expect(b.slice(10)).toBe("0000000000002000");
  });

  it("时钟回拨：沿用上次时间戳并继续递增，输出不倒退", () => {
    const clock = [2_000, 1_000, 1_500];
    const next = createUlidFactory({ now: () => clock.shift() ?? 0, fillRandom: (b) => b.fill(0) });
    const a = next();
    const b = next();
    const c = next();
    expect(decodeTime(b)).toBe(2_000);
    expect(decodeTime(c)).toBe(2_000);
    expect(a < b && b < c).toBe(true);
  });

  it("时间前进：取新时间戳与新随机段", () => {
    const clock = [1_000, 2_000];
    let fills = 0;
    const next = createUlidFactory({
      now: () => clock.shift() ?? 0,
      fillRandom: (b) => {
        fills += 1;
        b.fill(fills);
      },
    });
    const a = next();
    const b = next();
    expect(decodeTime(a)).toBe(1_000);
    expect(decodeTime(b)).toBe(2_000);
    expect(fills).toBe(2);
    expect(a < b).toBe(true);
  });

  it("随机段全 Z 再 +1 抛错而不静默回卷", () => {
    const next = createUlidFactory({ now: () => 1, fillRandom: (b) => b.fill(0xff) });
    expect(next().slice(10)).toBe("ZZZZZZZZZZZZZZZZ");
    expect(() => next()).toThrow(RangeError);
  });

  it("时间戳越过 48 bit 抛错", () => {
    const next = createUlidFactory({ now: () => 2 ** 48, fillRandom: (b) => b.fill(0) });
    expect(() => next()).toThrow(RangeError);
  });
});

describe("isUlid", () => {
  it("只认 26 位规范大写形", () => {
    expect(isUlid("01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe(true);
    expect(isUlid("01arz3ndektsv4rrffq69g5fav")).toBe(false); // 小写：规范可解析，仓内不认
    expect(isUlid("01ARZ3NDEKTSV4RRFFQ69G5FA")).toBe(false); // 25 位
    expect(isUlid("01ARZ3NDEKTSV4RRFFQ69G5FAVX")).toBe(false); // 27 位
    expect(isUlid("01ARZ3NDEKTSV4RRFFQ69G5FAI")).toBe(false); // 含 I
    expect(isUlid("81ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe(false); // 首位 > 7
    expect(isUlid("550e8400-e29b-41d4-a716-446655440000")).toBe(false); // UUID
    expect(isUlid(123)).toBe(false);
    expect(isUlid(null)).toBe(false);
  });
});

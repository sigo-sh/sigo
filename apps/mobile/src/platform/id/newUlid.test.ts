/**
 * kernel `newUlid()` 在 RN 壳测试运行时（jsdom vitest，`__DEV__` 等 RN 全局已注入）的运行时证明
 * （SIGLA-1931 AC「三端运行时各跑一次」）。
 *
 * 只盖「这个运行时的 `globalThis.crypto.getRandomValues` / `Date.now()` 喂进生成器仍出规范形、
 * 单调、不重复」；形态 / 进位 / 回拨等不变量在 kernel node 池（`packages/shared-kernel/src/id/ulid.test.ts`）。
 * 手机端生成的 `operationId`（幂等命令）与离线先建的业务 ID 都走它，经 `.` 门取。
 */
import { describe, expect, it } from "vitest";

import { isUlid, newUlid, withOperationId } from "@sigla/shared-kernel";

describe("newUlid（RN 壳运行时）", () => {
  it("26 位 Crockford base32、过 isUlid 守卫", () => {
    const id = newUlid();
    expect(id).toHaveLength(26);
    expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(isUlid(id)).toBe(true);
  });

  it("1 万次无重复且严格递增", () => {
    const seen = new Set<string>();
    let prev = "";
    for (let i = 0; i < 10_000; i++) {
      const id = newUlid();
      expect(id > prev).toBe(true);
      prev = id;
      seen.add(id);
    }
    expect(seen.size).toBe(10_000);
  });

  it("withOperationId 盖出的 operationId 是 ULID", () => {
    expect(isUlid(withOperationId({ kind: "probe" }).operationId)).toBe(true);
  });
});

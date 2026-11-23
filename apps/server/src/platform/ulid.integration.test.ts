/**
 * kernel `newUlid()` 在**真 workerd** 上的运行时证明（SIGLA-1931 AC「三端运行时各跑一次」）。
 *
 * 只盖 node 池证不到的那件事：workerd 的 `globalThis.crypto.getRandomValues` 与 `Date.now()`
 * 喂进生成器仍出规范形、单调、不重复——Worker 聚合（SOCIAL_DB / BILLING_DB / DO）的主键与
 * `operation_id` 全靠它。形态 / 进位 / 回拨等不变量在 kernel node 池（`src/id/ulid.test.ts`）。
 * 经 `/server` 门取，顺带钉住门上有这组导出（block 12a 禁 Worker 吃 `.` 门）。
 */
import { describe, expect, it } from "vitest";

import { isUlid, newUlid, withOperationId } from "@sigla/shared-kernel/server";

describe("newUlid（workerd）", () => {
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

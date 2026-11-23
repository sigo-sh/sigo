import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { hashUserId } from "./hashUserId";

describe("hashUserId", () => {
  it('= sha256("sigla-user:" + userId) 的前 16 hex', () => {
    const userId = "6f1c3c0e-2b7a-4c1e-9d2a-5b8e0f1a2c3d";
    const expected = createHash("sha256").update(`sigla-user:${userId}`).digest("hex").slice(0, 16);

    expect(hashUserId(userId)).toBe(expected);
    expect(hashUserId(userId)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("不同用户不同值、同一用户稳定", () => {
    expect(hashUserId("a")).toBe(hashUserId("a"));
    expect(hashUserId("a")).not.toBe(hashUserId("b"));
  });
});

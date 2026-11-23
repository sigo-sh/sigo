import { describe, expect, it } from "vitest";

import { ApprovalRouter } from "./approvalRouter";

describe("ApprovalRouter（ADR-0327 §6：按 effect 路由审批）", () => {
  const router = new ApprovalRouter<string>({
    venue_write: (call) => Promise.resolve(`venue:${call}`),
    persistent_change: (call) => Promise.resolve(`persistent:${call}`),
  });

  it("建审批的 effect 交给持有该种类的能力；不建审批的回 null", async () => {
    await expect(router.handlerFor({ approval: "venue_write" })?.("x")).resolves.toBe("venue:x");
    expect(router.handlerFor("read")).toBeNull();
    expect(router.handlerFor("unattended")).toBeNull();
  });

  it("种类没有持有方：路由即抛", () => {
    expect(() => router.handlerFor({ approval: "external_write" })).toThrow(
      'no holder for approval kind "external_write"',
    );
  });

  it("装配期断言：声明过的种类都要有持有方", () => {
    expect(() => router.assertCovers(["venue_write", "persistent_change"])).not.toThrow();
    expect(() =>
      router.assertCovers({ venue_write: undefined, external_write: undefined }),
    ).toThrow("approval kinds without a holder: external_write");
  });
});

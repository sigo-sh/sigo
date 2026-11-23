import { describe, expect, it, vi } from "vitest";

import { leaveAfterAccountFlow } from "./leaveAfterAccountFlow";

describe("leaveAfterAccountFlow", () => {
  it("默认收起整条流程回到栈底", () => {
    const router = { back: vi.fn(), dismissAll: vi.fn() };
    leaveAfterAccountFlow(router);
    expect(router.dismissAll).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
  });

  it("returnTo=previous ⇒ back，保留 onboarding / Backup & recovery 入口语义", () => {
    const router = { back: vi.fn(), dismissAll: vi.fn() };
    leaveAfterAccountFlow(router, "previous");
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.dismissAll).not.toHaveBeenCalled();
  });
});

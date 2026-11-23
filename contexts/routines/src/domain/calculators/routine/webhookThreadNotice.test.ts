import { describe, expect, it } from "vitest";

import { webhookThreadNoticeOf } from "./webhookThreadNotice";

describe("webhookThreadNoticeOf（SIGLA-2446）", () => {
  it("今天没出过 = 不提示", () => {
    expect(webhookThreadNoticeOf([])).toBeNull();
  });
  it("只挂最要紧的一条：日量顶满 > 队列满 > 过期", () => {
    expect(webhookThreadNoticeOf(["stale"])).toBe("stale");
    expect(webhookThreadNoticeOf(["stale", "busy"])).toBe("busy");
    expect(webhookThreadNoticeOf(["busy", "stale", "daily_limit"])).toBe("daily_limit");
  });
});

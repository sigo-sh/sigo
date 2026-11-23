import { describe, expect, it } from "vitest";

import { REPORT_AT_ATTEMPT, shouldReportConsumerFailure } from "./consumer";

describe("shouldReportConsumerFailure（SIG-45 review #3）", () => {
  it("推送意图会重试：只在第 REPORT_AT_ATTEMPT 次上报", () => {
    const at = (attempts: number) =>
      shouldReportConsumerFailure({
        event: "push_consumer_failed",
        kind: "bot",
        errorClass: "TypeError",
        attempts,
      });
    expect([1, 4, REPORT_AT_ATTEMPT, 6].map(at)).toEqual([false, false, true, false]);
  });

  it("已读同步失败即 ack、不再投递：第 1 次就上报", () => {
    expect(
      shouldReportConsumerFailure({
        event: "dm_read_sync_failed",
        kind: null,
        errorClass: "Error",
        attempts: 1,
      }),
    ).toBe(true);
  });
});

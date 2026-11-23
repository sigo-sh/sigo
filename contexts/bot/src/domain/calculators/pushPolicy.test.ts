import { describe, expect, it } from "vitest";

import {
  inPushCooldown,
  ownerNoticeIntentId,
  pushQuotaRemaining,
  routineApprovalPushReason,
  runPushIntentId,
  utcDay,
} from "./pushPolicy";

describe("推送投递判定", () => {
  const now = new Date("2026-10-25T08:00:00.000Z");

  it("冷却：上次推送后 cooldownMin 分钟内拦下，满了放行；0 = 不冷却", () => {
    expect(inPushCooldown(null, now, 60)).toBe(false);
    expect(inPushCooldown("2026-10-25T07:00:00.001Z", now, 60)).toBe(true);
    expect(inPushCooldown("2026-10-25T07:00:00.000Z", now, 60)).toBe(false);
    expect(inPushCooldown("2026-10-25T07:59:00.000Z", now, 0)).toBe(false);
  });

  it("幂等键由 run_id + 序号确定性派生，系统通知按种类 + 时刻派生", () => {
    expect(runPushIntentId("run-1", 0)).toBe("run-1:0");
    expect(runPushIntentId("run-1", 1)).toBe("run-1:1");
    expect(ownerNoticeIntentId("credential_invalid", "2026-10-25T08:00:00.000Z")).toBe(
      `owner:credential_invalid:${String(now.getTime())}`,
    );
  });

  it("UTC 日与余量（达上限后计数多记的一次不让余量变负）", () => {
    expect(utcDay(new Date("2026-10-25T23:59:59.999Z"))).toBe("2026-10-25");
    expect(pushQuotaRemaining(0, { perDay: 30, cooldownMin: 60 })).toBe(30);
    expect(pushQuotaRemaining(31, { perDay: 30, cooldownMin: 60 })).toBe(0);
  });

  it("Routine 转人审的锁屏原因（SIGLA-1835 / 1997）：端点优先于预算用完，其余一律待确认", () => {
    expect(routineApprovalPushReason(["custom_endpoint", "routine_budget_exhausted"])).toBe(
      "custom_endpoint",
    );
    expect(routineApprovalPushReason(["routine_budget_exhausted"])).toBe("budget_exhausted");
    expect(routineApprovalPushReason(["delegation_inactive", "tainted_context"])).toBe(
      "needs_review",
    );
  });
});

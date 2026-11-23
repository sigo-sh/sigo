import { describe, expect, it } from "vitest";

import { BACKUP_PASSWORD_CHECK_INTERVAL_MS, backupPasswordCheckDue } from "./backupPassword";

const DAY = 24 * 60 * 60 * 1000;
const VERIFIED_AT = 1_700_000_000_000;

describe("backupPasswordCheckDue —— 90 天提醒点", () => {
  it("提醒间隔是 90 天", () => {
    expect(BACKUP_PASSWORD_CHECK_INTERVAL_MS).toBe(90 * DAY);
  });

  it("开着：不满 90 天不提醒，满 90 天（含恰好那一刻）起提醒", () => {
    const state = { enabled: true, passwordVerifiedAt: VERIFIED_AT };
    expect(backupPasswordCheckDue(state, VERIFIED_AT)).toBe(false);
    expect(backupPasswordCheckDue(state, VERIFIED_AT + 90 * DAY - 1)).toBe(false);
    expect(backupPasswordCheckDue(state, VERIFIED_AT + 90 * DAY)).toBe(true);
    expect(backupPasswordCheckDue(state, VERIFIED_AT + 200 * DAY)).toBe(true);
  });

  it("开着却从没记过验证时间 ⇒ 提醒", () => {
    expect(backupPasswordCheckDue({ enabled: true, passwordVerifiedAt: undefined }, 0)).toBe(true);
  });

  it("开关关着没有备份密码 ⇒ 永不提醒", () => {
    expect(backupPasswordCheckDue({ enabled: false, passwordVerifiedAt: undefined }, 0)).toBe(
      false,
    );
    expect(
      backupPasswordCheckDue(
        { enabled: false, passwordVerifiedAt: VERIFIED_AT },
        VERIFIED_AT + 365 * DAY,
      ),
    ).toBe(false);
  });
});

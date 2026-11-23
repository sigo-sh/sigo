import { describe, expect, it } from "vitest";

import {
  formatGroupRetryCountdown,
  groupRejectionHidesBody,
  groupSendRejectionPlanOf,
} from "./groupSendRejection";

const NOW = Date.parse("2026-11-13T09:46:00.000Z");
const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();

describe("拒绝码 → Not sent 行的动作（ADR-0282 §2，照 *-group-rejection 稿）", () => {
  it.each(["RATE_LIMITED", "SLOW_MODE", "DUPLICATE", "JOIN_COOLDOWN", "TIMED_OUT"])(
    "%s 带剩余秒数：Retry 倒计时中不可点，只配 Delete",
    (code) => {
      const plan = groupSendRejectionPlanOf({ code, retryAt: at(9) }, { hasImages: false }, NOW);
      expect(plan).toEqual({
        code,
        retry: { secondsLeft: 9, ready: false },
        edit: false,
        join: false,
      });
    },
  );

  it("倒计时到 0（或已过）Retry 可点", () => {
    const plan = groupSendRejectionPlanOf(
      { code: "RATE_LIMITED", retryAt: at(-3) },
      { hasImages: false },
      NOW,
    );
    expect(plan.retry).toEqual({ secondsLeft: 0, ready: true });
  });

  it("不足 1 秒的余数向上取整（不提前放行）", () => {
    const plan = groupSendRejectionPlanOf(
      { code: "SLOW_MODE", retryAt: new Date(NOW + 1_200).toISOString() },
      { hasImages: false },
      NOW,
    );
    expect(plan.retry).toEqual({ secondsLeft: 2, ready: false });
  });

  it.each([
    "NOT_MEMBER",
    "LINK_NOT_ALLOWED",
    "ADDRESS_NOT_ALLOWED",
    "TOO_MANY_MENTIONS",
    "MENTION_ALL_FORBIDDEN",
    "BLOCKED_TERM",
    "RAID_MODE",
    "GROUP_ARCHIVED",
    "CHANNEL_READ_ONLY",
    "SOCIAL_SUSPENDED",
  ])("%s 没有剩余秒数：不给 Retry，给 Edit（不是成员给 Join group）/ Delete", (code) => {
    expect(groupSendRejectionPlanOf({ code, retryAt: null }, { hasImages: false }, NOW)).toEqual({
      code,
      retry: null,
      edit: code !== "NOT_MEMBER",
      join: code === "NOT_MEMBER",
    });
  });

  it("限速码缺剩余秒数（旧服务端）按无 Retry 处理：给 Edit", () => {
    const plan = groupSendRejectionPlanOf(
      { code: "RATE_LIMITED", retryAt: null },
      { hasImages: false },
      NOW,
    );
    expect(plan).toMatchObject({ retry: null, edit: true });
  });

  it("IMAGE_REJECTED：图片被拒只给 Delete（不能 Edit 回输入框）", () => {
    expect(
      groupSendRejectionPlanOf({ code: "IMAGE_REJECTED", retryAt: null }, { hasImages: true }, NOW),
    ).toEqual({ code: "IMAGE_REJECTED", retry: null, edit: false, join: false });
  });

  it("MEDIA_NOT_ALLOWED（带图）同样只给 Delete", () => {
    expect(
      groupSendRejectionPlanOf(
        { code: "MEDIA_NOT_ALLOWED", retryAt: null },
        { hasImages: true },
        NOW,
      ),
    ).toMatchObject({ retry: null, edit: false });
  });

  it("SECRET_DETECTED：本地也藏起原文，只给 Delete", () => {
    expect(
      groupSendRejectionPlanOf(
        { code: "SECRET_DETECTED", retryAt: null },
        { hasImages: false },
        NOW,
      ),
    ).toEqual({ code: "SECRET_DETECTED", retry: null, edit: false, join: false });
    expect(groupRejectionHidesBody("SECRET_DETECTED")).toBe(true);
    expect(groupRejectionHidesBody("BLOCKED_TERM")).toBe(false);
  });
});

describe("Retry 倒计时显示", () => {
  it.each([
    [0, "0s"],
    [42, "42s"],
    [60, "1m 0s"],
    [583, "9m 43s"],
    [3_600, "1h 0m"],
    [6_720, "1h 52m"],
    [86_400, "1d 0h"],
    [532_800, "6d 4h"],
  ])("%i 秒 → %s", (seconds, expected) => {
    expect(formatGroupRetryCountdown(seconds)).toBe(expected);
  });
});

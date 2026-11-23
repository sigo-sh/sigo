import { describe, expect, it } from "vitest";

import type { GroupNoticeView } from "../value-objects/groupProtocol";
import {
  groupActiveTimeoutUntil,
  groupThreadStatusOf,
  type GroupThreadStatusInput,
} from "./groupThreadStatus";

const NOW = Date.parse("2026-11-13T12:00:00.000Z");
const at = (offsetSeconds: number) => new Date(NOW + offsetSeconds * 1000).toISOString();

function notice(overrides: Partial<GroupNoticeView> = {}): GroupNoticeView {
  return {
    noticeId: "n1",
    kind: "timeout",
    reason: "spam",
    expiresAt: at(600),
    appealable: true,
    appealDeadline: at(7 * 86_400),
    appealStatus: "available",
    channelId: null,
    seq: null,
    createdAt: at(-60),
    ...overrides,
  };
}

function input(overrides: Partial<GroupThreadStatusInput> = {}): GroupThreadStatusInput {
  return {
    notices: [],
    timedOutUntil: null,
    archived: false,
    raid: null,
    localAppeals: new Map(),
    nowMs: NOW,
    ...overrides,
  };
}

describe("groupActiveTimeoutUntil", () => {
  it("未来时刻 = 禁言中；过期 / 坏值 / 缺省 = null", () => {
    expect(groupActiveTimeoutUntil(at(60), NOW)).toBe(at(60));
    expect(groupActiveTimeoutUntil(at(-1), NOW)).toBeNull();
    expect(groupActiveTimeoutUntil("garbage", NOW)).toBeNull();
    expect(groupActiveTimeoutUntil(null, NOW)).toBeNull();
    expect(groupActiveTimeoutUntil(undefined, NOW)).toBeNull();
  });
});

describe("处置通知过滤（SIGLA-2328 遗留：过期的禁言 / 撤权通知不再挂着）", () => {
  it("生效中的禁言：通知在、输入区换成倒计时", () => {
    const status = groupThreadStatusOf(input({ notices: [notice()], timedOutUntil: at(600) }));
    expect(status.notices).toHaveLength(1);
    // 禁言 11 分钟（处置于 60 秒前、到期在 600 秒后）。
    expect(status.notices[0]).toMatchObject({
      secondsLeft: 600,
      mutedMinutes: 11,
      appeal: "available",
    });
    expect(status.composerLock).toEqual({ kind: "muted", secondsLeft: 600 });
    expect(status.counting).toBe(true);
  });

  it("禁言过期：通知收起、输入区恢复", () => {
    const status = groupThreadStatusOf(
      input({ notices: [notice({ expiresAt: at(-5) })], timedOutUntil: null }),
    );
    expect(status.notices).toEqual([]);
    expect(status.composerLock).toBeNull();
  });

  it("新禁言叠在旧禁言上：只留最新一条", () => {
    const status = groupThreadStatusOf(
      input({
        notices: [
          notice({ noticeId: "new", expiresAt: at(3_600), createdAt: at(-10) }),
          notice({ noticeId: "old", expiresAt: at(300), createdAt: at(-120) }),
        ],
        timedOutUntil: at(3_600),
      }),
    );
    expect(status.notices.map((banner) => banner.notice.noticeId)).toEqual(["new"]);
  });

  it("禁言被提前解除（服务端 timedOutUntil = null）：通知即使没到期也收起", () => {
    const status = groupThreadStatusOf(input({ notices: [notice()], timedOutUntil: null }));
    expect(status.notices).toEqual([]);
    expect(status.composerLock).toBeNull();
  });

  it("旧服务端没有 timedOutUntil 字段：按通知自己的到期时刻判", () => {
    const status = groupThreadStatusOf(input({ notices: [notice()], timedOutUntil: undefined }));
    expect(status.composerLock).toEqual({ kind: "muted", secondsLeft: 600 });
  });

  it("撤权解除（socialSuspended = false）：撤权通知收起；撤权中只留最新一条并锁输入区", () => {
    const suspended = notice({ kind: "social_suspended", expiresAt: null, reason: "x" });
    expect(
      groupThreadStatusOf(input({ notices: [suspended], socialSuspended: false })).notices,
    ).toEqual([]);
    const active = groupThreadStatusOf(
      input({
        notices: [suspended, { ...suspended, noticeId: "older", createdAt: at(-999) }],
        socialSuspended: true,
      }),
    );
    expect(active.notices.map((banner) => banner.notice.noticeId)).toEqual(["n1"]);
    expect(active.composerLock).toEqual({ kind: "suspended" });
  });

  it("消息被删 / 移出：申诉期内显示，过了申诉期折叠成历史", () => {
    const removed = notice({ kind: "message_removed", expiresAt: null });
    expect(groupThreadStatusOf(input({ notices: [removed] })).notices).toHaveLength(1);
    expect(
      groupThreadStatusOf(
        input({ notices: [{ ...removed, appealDeadline: at(-1), appealStatus: "expired" }] }),
      ).notices,
    ).toEqual([]);
  });

  it("旧服务端没有申诉截止：按处置时刻 + 7 天推，过了就折叠", () => {
    // 旧服务端：没有 appealDeadline / appealStatus 两个字段。
    const {
      appealDeadline: _deadline,
      appealStatus: _status,
      ...old
    } = notice({ kind: "message_removed", expiresAt: null });
    expect(groupThreadStatusOf(input({ notices: [old] })).notices).toHaveLength(1);
    expect(
      groupThreadStatusOf(input({ notices: [{ ...old, createdAt: at(-8 * 86_400) }] })).notices,
    ).toEqual([]);
  });

  it("本地刚提交的申诉覆盖服务端状态；申诉成立的处置收起", () => {
    const removed = notice({ kind: "message_removed", expiresAt: null });
    expect(
      groupThreadStatusOf(input({ notices: [removed], localAppeals: new Map([["n1", "open"]]) }))
        .notices[0]?.appeal,
    ).toBe("open");
    expect(
      groupThreadStatusOf(input({ notices: [{ ...removed, appealStatus: "accepted" }] })).notices,
    ).toEqual([]);
  });

  it("最多两条", () => {
    const many = ["a", "b", "c"].map((id) =>
      notice({ noticeId: id, kind: "message_held", expiresAt: null }),
    );
    expect(groupThreadStatusOf(input({ notices: many })).notices).toHaveLength(2);
  });
});

describe("输入区锁", () => {
  it("归档优先于禁言", () => {
    expect(
      groupThreadStatusOf(input({ archived: true, timedOutUntil: at(60), notices: [notice()] }))
        .composerLock,
    ).toEqual({ kind: "archived" });
  });
});

describe("防突袭 staff 横幅", () => {
  it("自动开启：人数 + 约常速倍数 + 剩余", () => {
    const status = groupThreadStatusOf(
      input({
        raid: { until: at(1_740), auto: { joinsLastMinute: 148, joinsPriorHour: 708 } },
      }),
    );
    // 前 1 小时（59 分钟）均值 12/分钟 → 148 / 12 ≈ 12 倍。
    expect(status.raid).toEqual({
      until: at(1_740),
      secondsLeft: 1_740,
      joinsLastMinute: 148,
      multiple: 12,
    });
    expect(status.counting).toBe(true);
  });

  it("前 1 小时没人加入：没有倍数；手动开启：没有人数", () => {
    expect(
      groupThreadStatusOf(
        input({ raid: { until: at(60), auto: { joinsLastMinute: 120, joinsPriorHour: 0 } } }),
      ).raid,
    ).toMatchObject({ joinsLastMinute: 120, multiple: null });
    expect(groupThreadStatusOf(input({ raid: { until: at(60), auto: null } })).raid).toMatchObject({
      joinsLastMinute: null,
      multiple: null,
    });
  });

  it("到期 = 不显示", () => {
    expect(groupThreadStatusOf(input({ raid: { until: at(-1), auto: null } })).raid).toBeNull();
  });
});

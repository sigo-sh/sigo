import { describe, expect, it } from "vitest";

import { groupChannelBar, groupChannelGlyph, groupChannelReadOnly } from "./groupChannelBar";

const general = {
  channelId: "c-general",
  name: "general",
  audience: "members",
  postPolicy: "everyone",
  unreadCount: 0,
} as const;
const announcements = {
  channelId: "c-ann",
  name: "announcements",
  audience: "members",
  postPolicy: "staff",
  unreadCount: 3,
} as const;
const staff = {
  channelId: "c-staff",
  name: "staff",
  audience: "staff",
  postPolicy: "everyone",
  unreadCount: 1,
} as const;

describe("频道图标（ADR-0278 §6，照 *-group 稿）", () => {
  it("全体可读可发 = #；只有 staff 可见 = 锁；全体可读、只有 staff 能发 = 喇叭", () => {
    expect(groupChannelGlyph(general)).toBe("hash");
    expect(groupChannelGlyph(staff)).toBe("lock");
    expect(groupChannelGlyph(announcements)).toBe("megaphone");
  });

  it("staff 受众优先于发言权：staff 频道即便只许 staff 发也画锁", () => {
    expect(groupChannelGlyph({ audience: "staff", postPolicy: "staff" })).toBe("lock");
  });
});

describe("频道栏（SIGLA-2330）", () => {
  it("按传入顺序给出每个频道；当前频道不标未读点，其余有未读才标", () => {
    const bar = groupChannelBar({
      channels: [general, announcements, staff],
      activeChannelId: "c-staff",
      banned: false,
    });
    expect(bar).toEqual([
      { channelId: "c-general", name: "general", glyph: "hash", active: false, hasUnread: false },
      {
        channelId: "c-ann",
        name: "announcements",
        glyph: "megaphone",
        active: false,
        hasUnread: true,
      },
      { channelId: "c-staff", name: "staff", glyph: "lock", active: true, hasUnread: false },
    ]);
  });

  it("只有一个频道时整条不显示", () => {
    expect(groupChannelBar({ channels: [general], activeChannelId: null, banned: false })).toBe(
      null,
    );
  });

  it("被封禁不渲染频道栏（只留群头，不泄漏群内容）", () => {
    expect(
      groupChannelBar({ channels: [general, announcements], activeChannelId: null, banned: true }),
    ).toBe(null);
  });

  it("没有频道（私密群非成员 / 群不存在拿不到频道表）不渲染", () => {
    expect(groupChannelBar({ channels: [], activeChannelId: null, banned: false })).toBe(null);
  });
});

describe("只读频道的输入区（照 *-group-announcements 稿）", () => {
  it("普通成员在只许 staff 发的频道 = 只读", () => {
    expect(groupChannelReadOnly("member", announcements)).toBe(true);
  });

  it.each(["owner", "admin", "moderator"] as const)("%s 在公告频道可发", (role) => {
    expect(groupChannelReadOnly(role, announcements)).toBe(false);
  });

  it("全体可发的频道不只读；访客（非成员）走加入条，不算只读", () => {
    expect(groupChannelReadOnly("member", general)).toBe(false);
    expect(groupChannelReadOnly(null, announcements)).toBe(false);
  });

  it("还没选到频道不算只读", () => {
    expect(groupChannelReadOnly("member", undefined)).toBe(false);
  });
});

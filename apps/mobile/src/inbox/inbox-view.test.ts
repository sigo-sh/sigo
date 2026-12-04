import type { InboxEntry } from "@sigo/terminals/contract";
import { describe, expect, test } from "vitest";

import {
  accountInboxView,
  connectionMessage,
  effectiveFilter,
  elapsed,
  entryMeta,
  inboxEntryForReference,
  inboxFallbackForReference,
  kindLabel,
  terminalPlace,
  tileLetter,
} from "./inbox-view.ts";

const NOW = Date.parse("2026-11-25T12:00:00Z");

function entry(over: Partial<InboxEntry> = {}): InboxEntry {
  return {
    reference: { environmentId: "mac", coreId: "core", address: "t1" },
    group: "attention",
    state: "blocked",
    title: "SIGO-13 收尾",
    agent: null,
    kind: "permission",
    message: "要继续吗？",
    progress: null,
    since: NOW - 4 * 60_000,
    turn: 1,
    parent: null,
    cwd: "/Users/me/sigo",
    request: null,
    createdAt: 1,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
    ...over,
  };
}

describe("手机 Inbox 行的文字（IOSInbox / AndroidInbox 画板）", () => {
  test("等待时长：覆盖 0 秒、不足 1 分钟、分钟、小时与天；没有 status_ms 不显示", () => {
    expect(elapsed(NOW, NOW)).toBe("刚刚");
    expect(elapsed(NOW - 59_000, NOW)).toBe("刚刚");
    expect(elapsed(NOW - 60_000, NOW)).toBe("1 分钟");
    expect(elapsed(NOW - 4 * 60_000, NOW)).toBe("4 分钟");
    expect(elapsed(NOW - 3 * 3_600_000, NOW)).toBe("3 小时");
    expect(elapsed(NOW - 2 * 86_400_000, NOW)).toBe("2 天");
    expect(elapsed(NOW - 10_000, NOW)).toBe("刚刚");
    expect(elapsed(null, NOW)).toBe("");
  });

  test("kind 标签：已知 kind 译成中文，未知原样，error 写出错，非等你处理不显示", () => {
    expect(kindLabel(entry())).toBe("要权限");
    expect(kindLabel(entry({ kind: "question" }))).toBe("提问");
    expect(kindLabel(entry({ kind: "confirm" }))).toBe("confirm");
    expect(kindLabel(entry({ kind: null }))).toBe("等你回复");
    expect(kindLabel(entry({ state: "error", kind: null }))).toBe("出错");
    expect(kindLabel(entry({ state: "working", group: "active" }))).toBeUndefined();
  });

  test("说明行：目录 · helper 数 · 电脑名，离线时注明", () => {
    expect(entryMeta(entry(), 2, { name: "MacBook Pro", offline: false })).toBe(
      "sigo · 2 个 helper · MacBook Pro",
    );
    expect(entryMeta(entry({ cwd: null, progress: 40 }), 0, { name: "vps", offline: true })).toBe(
      "40% · vps · 离线",
    );
  });

  test("终端页副标题只取真实目录名；没有目录不伪造 Space", () => {
    expect(terminalPlace(entry(), "MacBook Pro")).toEqual({
      folder: "sigo",
      computer: "MacBook Pro",
    });
    expect(terminalPlace(entry({ cwd: null }), "MacBook Pro")).toBeUndefined();
  });

  test("行首字母取目录名首字符，没有目录用标题", () => {
    expect(tileLetter(entry())).toBe("S");
    expect(tileLetter(entry({ cwd: null, title: "审查 MR" }))).toBe("审");
  });
});

describe("核对成功后找回 Inbox 条目", () => {
  test("按终端引用命中条目或降级终端；找不到返回 undefined", () => {
    const inboxes = [
      {
        computer: { id: "mac", name: "MacBook Pro", online: true },
        connected: true,
        refused: undefined,
        inbox: {
          entries: [entry()],
          fallback: [
            {
              reference: { environmentId: "vps", coreId: "core", address: "t9" },
              title: "metrics",
            },
          ],
        },
      },
    ];
    expect(inboxEntryForReference(inboxes, entry().reference)?.title).toBe("SIGO-13 收尾");
    expect(
      inboxFallbackForReference(inboxes, {
        environmentId: "vps",
        coreId: "core",
        address: "t9",
      })?.title,
    ).toBe("metrics");
    expect(
      inboxEntryForReference(inboxes, { environmentId: "mac", coreId: "core", address: "t2" }),
    ).toBeUndefined();
    expect(
      inboxFallbackForReference(inboxes, { environmentId: "mac", coreId: "core", address: "t1" }),
    ).toBeUndefined();
  });
});

describe("多台电脑合并", () => {
  const mac = { id: "mac", name: "MacBook", online: true };
  const vps = { id: "vps", name: "vps-tokyo", online: true };

  test("没有已上报终端的电脑给出降级说明；筛选只看一台时只剩它的", () => {
    const inboxes = [
      {
        computer: mac,
        connected: true,
        refused: undefined,
        inbox: { entries: [entry()], fallback: null },
      },
      {
        computer: vps,
        connected: true,
        refused: undefined,
        inbox: {
          entries: [],
          fallback: [
            { reference: { environmentId: "vps", coreId: "core", address: "t9" }, title: "zsh" },
          ],
        },
      },
    ];
    const all = accountInboxView(inboxes, { kind: "all" });
    expect(all.degraded.map(({ computer }) => computer.id)).toEqual(["vps"]);
    expect(all.sections[0]?.rows).toHaveLength(1);
    const onlyMac = accountInboxView(inboxes, { kind: "computer", id: "mac" });
    expect(onlyMac.degraded).toEqual([]);
    const onlyVps = accountInboxView(inboxes, { kind: "computer", id: "vps" });
    expect(onlyVps.sections.every(({ rows }) => rows.length === 0)).toBe(true);
  });

  test("还没收到首个快照的在线电脑计入加载中；离线的不计", () => {
    const view = accountInboxView(
      [
        { computer: mac, connected: false, refused: undefined, inbox: undefined },
        {
          computer: { ...vps, online: false },
          connected: false,
          refused: undefined,
          inbox: undefined,
        },
      ],
      { kind: "all" },
    );
    expect(view.loading).toBe(1);
  });

  test("离线时只显示可核实的最后在线或断连时间，未取到快照时如实说明", () => {
    const offline = {
      computer: { ...vps, online: false },
      connected: false,
      refused: undefined,
      inbox: undefined,
    };
    expect(connectionMessage(offline, NOW)).toBe(
      "暂无失联前的 Inbox 状态。恢复连接后，Inbox 会自动更新。",
    );
    expect(
      connectionMessage(
        {
          ...offline,
          computer: { ...offline.computer, lastSeenAt: new Date(NOW) },
        },
        NOW,
      ),
    ).toContain("刚刚最后在线。");
    expect(
      connectionMessage(
        {
          ...offline,
          computer: { ...offline.computer, lastSeenAt: new Date(NOW - 59_000) },
        },
        NOW,
      ),
    ).toContain("刚刚最后在线。");
    expect(
      connectionMessage(
        {
          ...offline,
          computer: { ...offline.computer, lastSeenAt: new Date(NOW - 180_000) },
        },
        NOW,
      ),
    ).toContain("3 分钟前最后在线。");
    expect(
      connectionMessage(
        {
          ...offline,
          computer: { ...offline.computer, lastSeenAt: new Date(NOW - 2 * 3_600_000) },
        },
        NOW,
      ),
    ).toContain("2 小时前最后在线。");
    expect(
      connectionMessage(
        {
          ...offline,
          computer: vps,
          failure: { disconnectedAt: NOW - 15_000 },
        },
        NOW,
      ),
    ).toContain("刚刚连接断开。");
    expect(
      connectionMessage(
        {
          ...offline,
          computer: vps,
          failure: { disconnectedAt: NOW - 300_000 },
        },
        NOW,
      ),
    ).toContain("5 分钟前连接断开。");
  });

  test("筛选的电脑移出账号后回到全部", () => {
    const inboxes = [{ computer: mac, connected: true, refused: undefined, inbox: undefined }];
    expect(effectiveFilter({ kind: "computer", id: "vps" }, inboxes)).toEqual({ kind: "all" });
    expect(effectiveFilter({ kind: "computer", id: "mac" }, inboxes)).toEqual({
      kind: "computer",
      id: "mac",
    });
  });

  test("接力：取筛选范围内最近离开的在线电脑；离线电脑的不显示", () => {
    const handoff = (environmentId: string, leftAt: number) => ({
      reference: { environmentId, coreId: "core", address: "t7" },
      title: `${environmentId} 终端`,
      leftAt,
      expiresAt: leftAt + 2 * 3_600_000,
    });
    const inboxes = [
      {
        computer: mac,
        connected: true,
        refused: undefined,
        inbox: { entries: [], fallback: null, handoff: handoff("mac", NOW - 60_000) },
      },
      {
        computer: vps,
        connected: true,
        refused: undefined,
        inbox: { entries: [], fallback: null, handoff: handoff("vps", NOW - 120_000) },
      },
    ];
    const all = accountInboxView(inboxes, { kind: "all" });
    expect(all.handoff?.computer.name).toBe("MacBook");
    expect(all.handoff?.handoff.title).toBe("mac 终端");
    expect(accountInboxView(inboxes, { kind: "computer", id: "vps" }).handoff?.computer.id).toBe(
      "vps",
    );
    const macOffline = [{ ...inboxes[0]!, connected: false }, inboxes[1]!];
    expect(accountInboxView(macOffline, { kind: "all" }).handoff?.computer.id).toBe("vps");
    expect(
      accountInboxView([{ ...inboxes[0]!, inbox: { entries: [], fallback: null } }], {
        kind: "all",
      }).handoff,
    ).toBeUndefined();
  });
});

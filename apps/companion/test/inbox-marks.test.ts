import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { InboxMarks, type InboxSource } from "@sigo/notifications/server";
import {
  NO_INBOX_MARK,
  type InboxEntry,
  type InboxResolution,
  type TerminalInbox,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { afterEach, expect, test } from "vitest";

// 环境侧 Inbox 标记：已读按条目身份记、新 turn 变回未读；稍后提醒到点时请求仍有效就放回未读并留下
// 「已提醒」，过期就丢掉；静音按终端（地址 + 创建时间）记，终端结束后删除，新终端不受影响。
// 两个 InboxMarks 打开同一目录，模拟 Companion 与桌面主进程各自的连接。

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const step of cleanup.splice(0).toReversed()) step();
});

const reference = (address: string): TerminalReference => ({
  environmentId: "env",
  coreId: "core",
  address,
});

function entry(address: string, patch: Partial<InboxEntry> = {}): InboxEntry {
  return {
    reference: reference(address),
    createdAt: 100,
    group: "attention",
    state: "blocked",
    title: address,
    agent: null,
    kind: "question",
    message: "继续吗？",
    progress: null,
    since: 1000,
    turn: 1,
    parent: null,
    cwd: null,
    request: { reference: reference(address), createdAt: 100, turn: 1, blockedAt: 1000 },
    mark: NO_INBOX_MARK,
    ...patch,
  };
}

/** 可控的投影：`live` 里的地址算 live 终端（不论是否进 Inbox），其余是已结束。 */
function projection() {
  let inbox: TerminalInbox = { entries: [], fallback: null };
  const live = new Set<string>();
  const listeners = new Set<() => void>();
  const source: InboxSource = {
    current: () => ({
      inbox,
      resolve: (target): InboxResolution => {
        const { address } = "reference" in target ? target.reference : target;
        return live.has(address)
          ? { status: "current", reference: reference(address) }
          : { status: "terminal_unavailable" };
      },
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(entries: InboxEntry[], extraLive: string[] = []) {
      inbox = { entries, fallback: null };
      live.clear();
      for (const { reference } of entries) live.add(reference.address);
      for (const address of extraLive) live.add(address);
      for (const listener of listeners) listener();
    },
  };
}

function open(options: { now?: () => number; snoozeMs?: number } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "sigo-marks-"));
  const marks = new InboxMarks(directory, "env", options);
  cleanup.push(() => {
    marks.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, marks };
}

const markOf = (marks: InboxMarks, value: InboxEntry) =>
  marks.decorate({ entries: [value], fallback: null }).entries[0]?.mark;

test("已读按条目身份记：同一请求保持已读，新 turn 或换了状态变回未读", () => {
  const { marks } = open();
  marks.mark("read", entry("t1"));
  expect(markOf(marks, entry("t1"))).toEqual({ ...NO_INBOX_MARK, read: true });
  // 新 turn：请求身份变了。
  expect(markOf(marks, entry("t1", { turn: 2 }))?.read).toBe(false);
  // 同一 turn 进入 working：状态变了。
  expect(markOf(marks, entry("t1", { state: "working", group: "active", since: 2000 }))?.read).toBe(
    false,
  );
  // 同一地址上的新终端。
  expect(markOf(marks, entry("t1", { createdAt: 200 }))?.read).toBe(false);
});

test("另一进程写入的标记经 data_version 通知到订阅者（设备 A 标已读，设备 B 的流立刻看到）", async () => {
  const { directory, marks: companion } = open();
  const desktop = new InboxMarks(directory, "env");
  cleanup.push(() => desktop.close());
  let notified = 0;
  const off = companion.subscribe(() => (notified += 1));
  cleanup.push(off);
  desktop.mark("read", entry("t1"));
  await expect.poll(() => notified, { timeout: 3000 }).toBeGreaterThan(0);
  expect(markOf(companion, entry("t1"))?.read).toBe(true);
});

test("稍后提醒：到点前收起；到点时请求仍有效就回到未读并记下已提醒", () => {
  let now = 10_000;
  const { marks } = open({ now: () => now, snoozeMs: 60_000 });
  const { source, set } = projection();
  set([entry("t1")]);
  marks.mark("read", entry("t1"));
  marks.mark("snooze", entry("t1"));
  expect(markOf(marks, entry("t1"))).toEqual({
    read: true,
    snoozedUntil: 70_000,
    remindedAt: null,
    muted: false,
  });
  expect(marks.nextDue()).toBe(70_000);
  now = 69_999;
  marks.settle(source);
  expect(markOf(marks, entry("t1"))?.snoozedUntil).toBe(70_000);
  now = 70_000;
  marks.settle(source);
  expect(markOf(marks, entry("t1"))).toEqual({
    read: false,
    snoozedUntil: null,
    remindedAt: 70_000,
    muted: false,
  });
  expect(marks.nextDue()).toBeUndefined();
  // 请求随后被处理（进入新状态）：已提醒作废。
  set([entry("t1", { state: "working", group: "active", since: 80_000, request: null })]);
  marks.settle(source);
  expect(markOf(marks, entry("t1"))?.remindedAt).toBeNull();
});

test("稍后提醒期间请求被处理：到点时直接丢掉，不回到未读", () => {
  let now = 0;
  const { marks } = open({ now: () => now, snoozeMs: 1000 });
  const { source, set } = projection();
  set([entry("t1")]);
  marks.mark("snooze", entry("t1"));
  set([entry("t1", { turn: 2, since: 500, request: null, state: "working", group: "active" })]);
  now = 1000;
  marks.settle(source);
  // 原请求又出现也不再提醒：稍后提醒那一行已删除。
  expect(markOf(marks, entry("t1"))).toEqual(NO_INBOX_MARK);
});

test("静音按终端记，终端结束后删除；同一地址上的新终端不受影响", () => {
  const { marks } = open();
  const { source, set } = projection();
  set([entry("t1")]);
  marks.mark("mute", entry("t1"));
  // 新 turn 仍是同一终端，仍然静音。
  expect(markOf(marks, entry("t1", { turn: 5 }))?.muted).toBe(true);
  expect(markOf(marks, entry("t1", { createdAt: 300 }))?.muted).toBe(false);
  // 终端结束：core 还在，终端不在。
  set([]);
  marks.settle(source);
  set([entry("t1", { createdAt: 100 })]);
  expect(markOf(marks, entry("t1"))?.muted).toBe(false);
});

test("没进 Inbox 但仍 live 的终端保留标记；取消静音删除静音", () => {
  const { marks, directory } = open();
  const { source, set } = projection();
  marks.mark("mute", entry("t1"));
  set([], ["t1"]);
  marks.settle(source);
  expect(markOf(marks, entry("t1"))?.muted).toBe(true);
  marks.mark("unmute", entry("t1"));
  expect(markOf(marks, entry("t1"))?.muted).toBe(false);
  const db = new DatabaseSync(join(directory, "notifications.sqlite"));
  cleanup.push(() => db.close());
  expect(db.prepare("SELECT COUNT(*) AS n FROM inbox_marks").get()?.n).toBe(0);
});

test("run：到点自己醒来，不需要投影变化", async () => {
  const { marks } = open({ snoozeMs: 200 });
  const { source, set } = projection();
  set([entry("t1")]);
  const shutdown = new AbortController();
  const running = marks.run(source, shutdown.signal);
  cleanup.push(() => shutdown.abort());
  marks.mark("snooze", entry("t1"));
  expect(markOf(marks, entry("t1"))?.snoozedUntil).not.toBeNull();
  await expect.poll(() => markOf(marks, entry("t1"))?.remindedAt, { timeout: 3000 }).not.toBeNull();
  shutdown.abort();
  await running;
});

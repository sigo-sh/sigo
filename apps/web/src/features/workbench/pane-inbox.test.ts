import type { InboxEntry, InboxGroup } from "@sigo/terminals/contract";
import { NO_INBOX_MARK } from "@sigo/terminals/contract";
import { expect, test, vi } from "vitest";

import { PaneInbox } from "./pane-inbox.ts";

// 窗格只订阅自己终端的 Inbox 条目（SIGO-298 偏差 3）：别的终端的条目变化时，这个窗格读到的还是同一个对象。

const STATE = { attention: "blocked", active: "working", done: "done", idle: "idle" } as const;

function entry(address: string, group: InboxGroup): InboxEntry {
  const reference = { environmentId: "env", coreId: "core", address };
  return {
    reference,
    createdAt: 1,
    group,
    state: STATE[group],
    title: address,
    agent: null,
    kind: null,
    message: null,
    progress: null,
    since: 5,
    turn: 0,
    parent: null,
    cwd: null,
    request: null,
    mark: NO_INBOX_MARK,
  };
}

const at = (address: string) => ({ environmentId: "env", coreId: "core", address });

test("别的终端的条目变化时，窗格读到同一个对象；自己的变化才换", () => {
  const inbox = new PaneInbox();
  const a = entry("a", "active");
  const b = entry("b", "attention");
  inbox.set([a, b]);
  const first = inbox.read(at("a"));
  expect(first.entry).toBe(a);
  expect(first.attention).toBeUndefined();
  const listener = vi.fn();
  inbox.subscribe(listener);

  // 只有 b 变了（结构共享下 a 还是同一个对象）。
  inbox.set([a, entry("b", "done")]);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(inbox.read(at("a"))).toBe(first);

  // a 自己进了等你处理：换成新对象，带等你回复条。
  const blocked = entry("a", "attention");
  inbox.set([blocked, entry("b", "done")]);
  const next = inbox.read(at("a"));
  expect(next).not.toBe(first);
  expect(next.entry).toBe(blocked);
  expect(next.attention).toEqual({ since: 5, others: 0 });
});

test("等你处理的窗格跟着「还有 N 个在等你」变", () => {
  const inbox = new PaneInbox();
  const a = entry("a", "attention");
  inbox.set([a]);
  const alone = inbox.read(at("a"));
  expect(alone.attention).toEqual({ since: 5, others: 0 });
  inbox.set([a, entry("b", "attention")]);
  expect(inbox.read(at("a")).attention).toEqual({ since: 5, others: 1 });
});

test("没有条目或没有终端的窗格读到空", () => {
  const inbox = new PaneInbox();
  inbox.set([entry("a", "active")]);
  expect(inbox.read(at("x"))).toEqual({ entry: undefined, attention: undefined });
  expect(inbox.read(at(""))).toBe(inbox.read(at("y")));
});

import {
  arrangeInbox,
  attentionOrder,
  nextAttention,
  type InboxEntry,
  type InboxGroup,
} from "@sigo/terminals/contract";
import { describe, expect, test } from "vitest";

// 侧栏排列：分组顺序、helper 挂父条目、⌘J 顺序。期望值按 MainCards 画板和领域模型第 0 节手写。

const GROUP_OF: Record<string, InboxGroup> = {
  blocked: "attention",
  error: "attention",
  working: "active",
  done: "done",
  idle: "idle",
};

function entry(
  address: string,
  state: "blocked" | "error" | "working" | "done" | "idle",
  since: number,
  parent?: string,
): InboxEntry {
  const reference = { environmentId: "env", coreId: "core", address };
  return {
    reference,
    group: GROUP_OF[state]!,
    state,
    title: address,
    agent: null,
    kind: null,
    message: null,
    progress: null,
    since,
    turn: 1,
    parent: parent ? { ...reference, address: parent } : null,
    cwd: null,
    request: null,
    createdAt: 1,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
  };
}

const addresses = (entries: InboxEntry[]) => entries.map(({ reference }) => reference.address);

describe("arrangeInbox", () => {
  const entries = [
    entry("t1", "working", 100),
    entry("t2", "blocked", 200),
    entry("t3", "working", 300, "t1"),
    entry("t4", "done", 400, "t1"),
    entry("t5", "done", 50),
    entry("t6", "idle", 60),
    entry("t7", "error", 500),
    entry("t8", "blocked", 600, "t1"),
    entry("t9", "working", 700, "t3"),
    entry("t10", "working", 800, "gone"),
  ];
  const sections = arrangeInbox(entries);

  test("四组按等你处理、进行中、已完成、空闲排列，组内新的在前", () => {
    expect(sections.map(({ group }) => group)).toEqual(["attention", "active", "done", "idle"]);
    expect(sections.map(({ rows }) => addresses(rows.map((row) => row.entry)))).toEqual([
      ["t7", "t2"],
      ["t10", "t1"],
      ["t5"],
      ["t6"],
    ]);
  });

  test("helper 挂在最上层父条目下，不单独占行；父终端不在 Inbox 时自己成为顶层", () => {
    const parent = sections[1]!.rows.find((row) => row.entry.reference.address === "t1")!;
    // t9 的父是 t3，t3 的父是 t1：都归到 t1 下，按分组与时间排。
    expect(addresses(parent.helpers)).toEqual(["t8", "t9", "t3", "t4"]);
    expect(sections[1]!.rows.find((row) => row.entry.reference.address === "t10")).toBeDefined();
  });

  test("⌘J 依次走过等你处理（含 helper），到末尾回到开头", () => {
    expect(addresses(attentionOrder(sections))).toEqual(["t7", "t2", "t8"]);
    const next = (address?: string) =>
      nextAttention(
        sections,
        address ? { environmentId: "env", coreId: "core", address } : undefined,
      )?.reference.address;
    expect(next()).toBe("t7");
    expect(next("t7")).toBe("t2");
    expect(next("t2")).toBe("t8");
    expect(next("t8")).toBe("t7");
    expect(next("t1")).toBe("t7");
  });

  test("没有等你处理时 ⌘J 不跳", () => {
    expect(nextAttention(arrangeInbox([entry("t1", "working", 1)]), undefined)).toBeUndefined();
  });

  test("当前终端是唯一待处理项时 ⌘J 放行", () => {
    const only = entry("t1", "blocked", 1);
    const inbox = arrangeInbox([only, entry("t2", "working", 2)]);
    expect(nextAttention(inbox, only.reference)).toBeUndefined();
    expect(nextAttention(inbox, undefined)).toEqual(only);
  });

  test("父子成环时不死循环", () => {
    const cycle = arrangeInbox([entry("a", "working", 1, "b"), entry("b", "working", 2, "a")]);
    const rows = cycle[1]!.rows;
    expect(rows.length + rows.reduce((sum, row) => sum + row.helpers.length, 0)).toBe(2);
  });
});

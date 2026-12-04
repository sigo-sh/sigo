import type { InboxEntry, InboxGroup, InboxMark } from "@sigo/terminals/contract";
import { NO_INBOX_MARK } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import {
  agentLabel,
  agoLabel,
  exitLabel,
  holderName,
  lostLabel,
  otherInputLabel,
  otherInputNoticeLabel,
  paneAttention,
  paneEntry,
  undeliveredKey,
  waitedLabel,
  waitingEntries,
} from "./pane-status.ts";

// G3 窗格标题栏和等你回复条：「还有 N 个在等你」与侧栏角标同一口径，时长按分钟，胶囊里的操作方名字。

const STATE = { attention: "blocked", active: "working", done: "done", idle: "idle" } as const;

function entry(
  address: string,
  group: InboxGroup,
  options: { mark?: Partial<InboxMark>; parent?: string; since?: number; coreId?: string } = {},
): InboxEntry {
  const reference = { environmentId: "env", coreId: options.coreId ?? "core", address };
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
    since: options.since ?? 0,
    turn: 0,
    parent: options.parent ? { ...reference, address: options.parent } : null,
    cwd: null,
    request: null,
    mark: { ...NO_INBOX_MARK, ...options.mark },
  };
}

const at = (address: string, coreId = "core") => ({ environmentId: "env", coreId, address });

test("窗格条目按环境、core、地址找；没上报的终端没有条目", () => {
  const entries = [entry("t1", "active"), entry("t2", "idle", { coreId: "other" })];
  expect(paneEntry(entries, at("t1"))?.group).toBe("active");
  expect(paneEntry(entries, at("t2"))).toBeUndefined();
  expect(paneEntry(entries, at("t9"))).toBeUndefined();
});

test("只有等你处理的窗格有回复条", () => {
  const entries = [entry("t1", "active"), entry("t2", "done")];
  expect(paneAttention(entries, at("t1"))).toBeUndefined();
  expect(paneAttention(entries, at("t2"))).toBeUndefined();
  expect(paneAttention(entries, at("t9"))).toBeUndefined();
});

test("还有 N 个在等你：侧栏角标的数减去自己，计入需要处理的子 Agent，静音、稍后提醒中的不算", () => {
  const entries = [
    entry("t1", "attention", { since: 5 }),
    entry("t2", "attention"),
    entry("t3", "attention", { mark: { muted: true } }),
    entry("t4", "attention", { mark: { snoozedUntil: 99 } }),
    entry("t5", "attention", { parent: "t6" }),
    entry("t6", "active"),
    entry("t7", "attention", { coreId: "other" }),
  ];
  // t5 的请求使父行进入需要处理，计的是 t5 这项请求。
  expect(waitingEntries(entries).map(({ reference }) => reference.address)).toEqual([
    "t1",
    "t2",
    "t5",
    "t7",
  ]);
  expect(paneAttention(entries, at("t1"))).toEqual({ since: 5, others: 3 });
  // 自己是静音的：仍显示回复条，角标里本来就没有它。
  expect(paneAttention(entries, at("t3"))).toEqual({ since: 0, others: 4 });
  expect(paneAttention([entry("t1", "attention")], at("t1"))).toEqual({ since: 0, others: 0 });
});

test("等了多久：不到一分钟写刚刚，按分钟，满一小时按小时", () => {
  const minute = 60_000;
  expect(waitedLabel(null, 0)).toBe("");
  expect(waitedLabel(1000, 1000 + 59_000)).toBe("刚刚");
  expect(waitedLabel(0, 4 * minute + 30_000)).toBe("4 分钟");
  expect(waitedLabel(0, 59 * minute)).toBe("59 分钟");
  expect(waitedLabel(0, 125 * minute)).toBe("2 小时");
  // 时钟偏差导致 since 在未来时按刚刚。
  expect(waitedLabel(5 * minute, 0)).toBe("刚刚");
});

test("操作方：设备用显示名，未命名写另一台设备；本机在桌面上是另一个窗格", () => {
  expect(holderName({ kind: "device", name: "iPhone" }, false)).toBe("iPhone");
  expect(holderName({ kind: "device", name: " " }, true)).toBe("另一台设备");
  expect(holderName({ kind: "device", name: null }, false)).toBe("另一台设备");
  expect(holderName(undefined, false)).toBe("另一台设备");
  expect(holderName({ kind: "computer" }, false)).toBe("这台电脑");
  expect(holderName({ kind: "computer" }, true)).toBe("另一个窗格");
  expect(otherInputLabel("iPhone")).toBe("iPhone 刚输入过");
  expect(otherInputLabel("这台电脑")).toBe("这台电脑 刚输入过");
});

// G6a 窗格异常态的文案（DeskStatePanes 画板）。

test("退出条写代码和多久以前；被信号结束时不写代码", () => {
  const now = 10 * 60_000;
  expect(exitLabel(1, now - 2 * 60_000, now)).toBe("进程已退出 · 代码 1 · 2 分钟前");
  expect(exitLabel(0, now - 10_000, now)).toBe("进程已退出 · 代码 0 · 刚刚");
  expect(exitLabel(null, null, now)).toBe("进程已退出");
  expect(agoLabel(null, now)).toBe("");
  expect(agoLabel(now, now)).toBe("刚刚");
  expect(agoLabel(now - 59_000, now)).toBe("刚刚");
  expect(agoLabel(now - 60_000, now)).toBe("1 分钟前");
  expect(agoLabel(now - 2 * 3_600_000, now + 2 * 3_600_000)).toBe("4 小时前");
});

test("失联条写电脑名和失联多久", () => {
  const now = 10 * 60_000;
  expect(lostLabel("vps-tokyo", now - 3 * 60_000, now)).toBe(
    "vps-tokyo 失联 3 分钟 · 这是失联前的画面，agent 照常在跑",
  );
  expect(lostLabel("小明的电脑", now, now)).toBe(
    "小明的电脑 刚刚失联 · 这是失联前的画面，agent 照常在跑",
  );
  expect(lostLabel("小明的电脑", now - 59_000, now)).toBe(
    "小明的电脑 刚刚失联 · 这是失联前的画面，agent 照常在跑",
  );
  expect(lostLabel("vps-tokyo", now - 2 * 3_600_000, now)).toBe(
    "vps-tokyo 失联 2 小时 · 这是失联前的画面，agent 照常在跑",
  );
});

test("别处输入提示：统一空格分隔设备名与状态文案；只回显可见的短输入", () => {
  expect(otherInputLabel("iPhone 17 Pro")).toBe("iPhone 17 Pro 刚输入过");
  expect(otherInputLabel("另一台设备")).toBe("另一台设备 刚输入过");
  expect(otherInputNoticeLabel("iPhone 17 Pro")).toBe("iPhone 17 Pro 刚在这个终端输入");
  expect(otherInputNoticeLabel("这台电脑")).toBe("这台电脑 刚在这个终端输入");
  expect(undeliveredKey("y")).toBe("y");
  expect(undeliveredKey("y\r")).toBe("y");
  expect(undeliveredKey("\x1b[A")).toBeUndefined();
  expect(undeliveredKey("a very long pasted line")).toBeUndefined();
  expect(undeliveredKey(" ")).toBeUndefined();
});

test("agent 名：claude-code 显示成 claude，其余原样，没上报为空", () => {
  // `claude-code` 是真实 Claude Code 经 core 上报的 status.app（hc get 核实）。
  expect(agentLabel("claude-code")).toBe("claude");
  expect(agentLabel("codex")).toBe("codex");
  expect(agentLabel("opencode")).toBe("opencode");
  expect(agentLabel("my-agent")).toBe("my-agent");
  expect(agentLabel("constructor")).toBe("constructor");
  expect(agentLabel("  ")).toBeNull();
  expect(agentLabel(null)).toBeNull();
});

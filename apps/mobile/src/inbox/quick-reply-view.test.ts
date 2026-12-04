import { expect, test } from "vitest";

import {
  agentNow,
  ago,
  CARD_REPLY_KEYS,
  cardKeyLabel,
  describeInput,
  handlerName,
  KEY_ROWS,
  keyGlyph,
  staleCopy,
} from "./quick-reply-view.ts";

const NOW = Date.parse("2026-11-26T12:00:00Z");

test("快速回复按键栏只有一行 1–3、⏎、esc", () => {
  expect(KEY_ROWS).toEqual([["1", "2", "3", "enter", "esc"]]);
  expect(KEY_ROWS.flat().map(keyGlyph)).toEqual(["1", "2", "3", "⏎", "esc"]);
});

test("卡内回复键只有 1–3、⏎、Esc，读屏名按画板写「发送 …」", () => {
  expect(CARD_REPLY_KEYS).toEqual(["1", "2", "3", "enter", "esc"]);
  expect(CARD_REPLY_KEYS.map(cardKeyLabel)).toEqual([
    "发送 1",
    "发送 2",
    "发送 3",
    "发送回车",
    "发送 esc",
  ]);
});

test("过期页：对得上处理者写设备名与时间，对不上写「已在别处处理」", () => {
  const handled = {
    status: "handled" as const,
    agent: { state: "idle" as const, title: "SIGO-13 收尾", since: NOW - 60_000 },
    handler: {
      holder: { kind: "device" as const, name: "Ada 的 iPhone" },
      at: NOW - 6 * 60_000,
      input: { kind: "key" as const, key: "2" as const },
    },
  };
  expect(handlerName(handled.handler.holder, "MacBook Pro")).toBe("Ada 的 iPhone");
  expect(handlerName({ kind: "computer" }, "MacBook Pro")).toBe("MacBook Pro");
  expect(handlerName({ kind: "device", name: null }, "MacBook Pro")).toBe("另一台设备");
  expect(ago(NOW, NOW)).toBe("刚刚");
  expect(ago(NOW - 59_000, NOW)).toBe("刚刚");
  expect(ago(NOW - 60_000, NOW)).toBe("1 分钟前");
  expect(ago(handled.handler.at, NOW)).toBe("6 分钟前");
  expect(ago(NOW - 2 * 3_600_000, NOW)).toBe("2 小时前");
  expect(ago(NOW - 10_000, NOW)).toBe("刚刚");
  expect(describeInput(handled.handler.input)).toBe("按 2");
  expect(describeInput({ kind: "key", key: "enter" })).toBe("回车");
  expect(describeInput({ kind: "text", text: "先等等" })).toBe("先等等");
  expect(describeInput(null)).toBe("在终端里输入");
  expect(staleCopy(handled, "MacBook Pro")).toMatchObject({
    title: "这个问题已经处理过了",
    body: expect.stringContaining("有人在 MacBook Pro 上答复了"),
    canOpen: true,
  });
  expect(staleCopy({ ...handled, handler: null }, null).body).toContain("已在别处处理");
  expect(agentNow(handled.agent)).toEqual({ text: "agent 现在空闲", group: "idle" });
  expect(agentNow({ ...handled.agent, state: "working" })).toEqual({
    text: "agent 现在进行中",
    group: "active",
  });
  expect(agentNow(null)).toEqual({ text: "终端已经结束", group: null });
  expect(
    staleCopy({ status: "terminal_unavailable", agent: null, handler: null }, null).canOpen,
  ).toBe(false);
});

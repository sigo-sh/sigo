import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { unreadAboveCount, unreadDividerOf } from "@sigla/conversation-store";

import { botUnreadRule, threadViewOf } from "./threadView";

const msg = (id: string, role: UIMessage["role"], text = id, createdAt?: string): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
  ...(createdAt === undefined ? {} : { metadata: { createdAt } }),
});

describe("未读分界与计数", () => {
  const BOUNDARY = "2026-11-01T08:00:00.000Z";
  const thread = [
    msg("u1", "user", "q", "2026-11-01T07:00:00.000Z"),
    msg("a1", "assistant", "old", "2026-11-01T07:00:01.000Z"),
    msg("r1", "user", "routine", "2026-11-01T09:00:00.000Z"),
    msg("a2", "assistant", "new", "2026-11-01T09:00:01.000Z"),
    msg("a3", "assistant", "newer", "2026-11-01T10:00:00.000Z"),
  ];

  it("分界在分界时刻之后的第一条 bot 产出前（用户 / Routine 输入不算未读）", () => {
    expect(unreadDividerOf(thread, BOUNDARY, botUnreadRule)).toBe("a2");
  });

  it("从未打开过（null）→ 第一条 bot 产出；没有 bot 产出 → 没有分界", () => {
    expect(unreadDividerOf(thread, null, botUnreadRule)).toBe("a1");
    expect(unreadDividerOf([msg("u1", "user")], null, botUnreadRule)).toBeNull();
  });

  it("全部已读 / 没有时刻（迁移前的消息）→ 没有分界", () => {
    expect(unreadDividerOf(thread, "2026-11-02T00:00:00.000Z", botUnreadRule)).toBeNull();
    expect(unreadDividerOf([msg("a9", "assistant")], BOUNDARY, botUnreadRule)).toBeNull();
  });

  it("「↑ N 条未读」= 视口首条之前的未读 bot 消息数", () => {
    expect(unreadAboveCount(thread, "a2", "a3", botUnreadRule)).toBe(1);
    expect(unreadAboveCount(thread, "a2", "u1", botUnreadRule)).toBe(0);
    // 视口已经越过最后一条未读（首条在列表外）→ 全算
    expect(unreadAboveCount(thread, "a2", null, botUnreadRule)).toBe(2);
    expect(unreadAboveCount(thread, null, "a3", botUnreadRule)).toBe(0);
  });
});

describe("threadViewOf（store ⊕ 在途层）", () => {
  const store = [msg("u1", "user"), msg("a1", "assistant", "full")];

  it("在途层里 id 不在 store 的追加在末尾（正在发的用户消息 + 正在流的 assistant）", () => {
    const view = threadViewOf(store, [msg("u2", "user"), msg("a2", "assistant", "stre")], {
      busy: true,
      recovering: false,
    });
    expect(view.map((message) => message.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("busy 期间同 id 以在途层为准（流式进度比快照新）；空闲时以 store 为准", () => {
    const streaming = [msg("a1", "assistant", "full + more")];
    expect(threadViewOf(store, streaming, { busy: true, recovering: false })[1]).toBe(streaming[0]);
    expect(threadViewOf(store, streaming, { busy: false, recovering: false })[1]).toBe(store[1]);
  });

  it("续写（驱逐恢复）：id 不在 store 的后半截 assistant 并到 store 末条 assistant 后面", () => {
    const tail = msg("rand", "assistant", " second half");
    const view = threadViewOf(store, [tail], { busy: true, recovering: true });
    expect(view).toHaveLength(2);
    expect(view[1]?.id).toBe("a1");
    expect(view[1]?.parts).toEqual([
      { type: "text", text: "full" },
      { type: "text", text: " second half" },
    ]);
  });

  it("没有在途消息 → 原样返回 store（引用不变）", () => {
    expect(threadViewOf(store, [], { busy: false, recovering: false })).toBe(store);
  });
});

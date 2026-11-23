import { describe, expect, it } from "vitest";

import {
  conversationCursorOf,
  initialConversationState,
  reduceConversation,
  replicaOf,
  type ConversationReplica,
  type ConversationState,
} from "./conversationState";

interface Msg {
  readonly id: string;
  readonly text?: string;
}

const m = (id: string, text?: string): Msg => (text === undefined ? { id } : { id, text });
const ids = (state: ConversationState<Msg, string | null>) =>
  state.messages.map((message) => message.id);

const REPLICA: ConversationReplica<Msg> = {
  version: 7,
  messages: [m("u1"), m("a1")],
  hasOlder: true,
  readingAnchor: { messageId: "u1", offset: 12 },
};

function reset(
  messages: Msg[],
  version = 10,
  hasOlder = false,
  readBoundary: string | null = null,
) {
  return {
    type: "sync",
    frame: {
      kind: "sync",
      mode: "reset",
      messages,
      version,
      hasOlder,
      readBoundary,
    },
  } as const;
}

function syncDelta(messages: Msg[], version = 10, readBoundary: string | null = null) {
  return {
    type: "sync",
    frame: { kind: "sync", mode: "delta", messages, version, readBoundary },
  } as const;
}

describe("同步态机", () => {
  it("有副本端口：hydrating →（读到副本）syncing →（同步帧）synced", () => {
    let state = initialConversationState<Msg, string | null>({ hydrate: true });
    expect(state.syncState).toBe("hydrating");
    state = reduceConversation(state, { type: "replica_loaded", replica: REPLICA });
    expect(state).toMatchObject({ syncState: "syncing", version: 7, hasOlder: true });
    expect(state.readingAnchor).toEqual(REPLICA.readingAnchor);
    expect(ids(state)).toEqual(["u1", "a1"]);
    state = reduceConversation(state, syncDelta([m("a2")], 9, "2026-11-01T08:00:00.000Z"));
    expect(state).toMatchObject({
      syncState: "synced",
      version: 9,
      hasOlder: true,
      readBoundary: "2026-11-01T08:00:00.000Z",
    });
    expect(ids(state)).toEqual(["u1", "a1", "a2"]);
  });

  it("没有副本端口 → 直接 syncing；没读到副本同样 syncing（0 条）", () => {
    expect(initialConversationState<Msg, string | null>({ hydrate: false }).syncState).toBe(
      "syncing",
    );
    const state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: true }),
      {
        type: "replica_loaded",
        replica: null,
      },
    );
    expect(state).toMatchObject({ syncState: "syncing", messages: [], version: null });
  });

  it("同步帧先于副本到：副本作废，不回退到旧数据", () => {
    let state = initialConversationState<Msg, string | null>({ hydrate: true });
    state = reduceConversation(state, reset([m("x1")], 3));
    state = reduceConversation(state, { type: "replica_loaded", replica: REPLICA });
    expect(state.syncState).toBe("synced");
    expect(ids(state)).toEqual(["x1"]);
  });

  it("游标不连续（reset）：整份丢弃副本，以服务端最近 50 条为准", () => {
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: true }),
      {
        type: "replica_loaded",
        replica: REPLICA,
      },
    );
    state = reduceConversation(state, reset([m("p1"), m("p2")], 40, false));
    expect(ids(state)).toEqual(["p1", "p2"]);
    expect(state).toMatchObject({ syncState: "synced", version: 40, hasOlder: false });
    // 阅读锚点是本设备的视口记忆，不随 reset 丢（落点决策会判它还在不在）
    expect(state.readingAnchor).toEqual(REPLICA.readingAnchor);
  });

  it("增量帧：按 id 替换、新 id 追加到末尾；版本号前移", () => {
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset([m("u1"), m("a1", "old")]),
    );
    state = reduceConversation(state, {
      type: "delta",
      frame: { kind: "delta", messages: [m("a1", "new"), m("u2")], version: 11 },
    });
    expect(state.messages).toEqual([m("u1"), m("a1", "new"), m("u2")]);
    expect(state.version).toBe(11);
  });

  it("重连后再来一份同步帧仍是 synced（已同步过的会话不回退到同步中，避免空会话闪烁）", () => {
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset([], 0),
    );
    state = reduceConversation(state, syncDelta([], 0, "2026-11-01T09:00:00.000Z"));
    expect(state).toMatchObject({ syncState: "synced", readBoundary: "2026-11-01T09:00:00.000Z" });
  });

  it("loadOlder：只接最早一条之前那页（过期的页丢弃）、去重前插、更新 hasOlder", () => {
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset([m("m3"), m("m4")], 5, true),
    );
    state = reduceConversation(state, {
      type: "older_loaded",
      beforeId: "m3",
      result: { messages: [m("m1"), m("m2"), m("m3")], hasOlder: false },
    });
    expect(ids(state)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(state.hasOlder).toBe(false);
    const stale = reduceConversation(state, {
      type: "older_loaded",
      beforeId: "m3",
      result: { messages: [m("m0")], hasOlder: true },
    });
    expect(stale).toBe(state);
  });

  it("cursor_lost（loadOlder 游标不在会话里）：游标作废，下次连接不带 since 拿 reset", () => {
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset([m("a")], 4, true),
    );
    expect(conversationCursorOf(state)).toEqual({ lastMessageId: "a", version: 4 });
    state = reduceConversation(state, { type: "cursor_lost" });
    expect(conversationCursorOf(state)).toBeNull();
    expect(ids(state)).toEqual(["a"]);
    state = reduceConversation(state, reset([m("b")], 9));
    expect(conversationCursorOf(state)).toEqual({ lastMessageId: "b", version: 9 });
  });

  it("阅读锚点可存可清", () => {
    const anchor = { messageId: "a1", offset: -4 };
    let state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      {
        type: "anchor_saved",
        anchor,
      },
    );
    expect(state.readingAnchor).toEqual(anchor);
    state = reduceConversation(state, { type: "anchor_saved", anchor: null });
    expect(state.readingAnchor).toBeNull();
  });
});

describe("conversationCursorOf / replicaOf", () => {
  it("还没有任何来源 → 不写副本", () => {
    expect(replicaOf(initialConversationState<Msg, string | null>({ hydrate: false }))).toBeNull();
  });

  it("没有版本或没有消息 → 不带游标", () => {
    expect(
      conversationCursorOf(initialConversationState<Msg, string | null>({ hydrate: false })),
    ).toBeNull();
    const empty = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset([], 3),
    );
    expect(conversationCursorOf(empty)).toBeNull();
  });

  it("副本只留最近 50 条；截掉过就记 hasOlder", () => {
    const many = Array.from({ length: 60 }, (_, i) => m(`m${String(i)}`));
    const state = reduceConversation(
      initialConversationState<Msg, string | null>({ hydrate: false }),
      reset(many, 12, false),
    );
    const replica = replicaOf(state);
    expect(replica?.messages).toHaveLength(50);
    expect(replica?.messages[0]?.id).toBe("m10");
    expect(replica).toMatchObject({ version: 12, hasOlder: true, readingAnchor: null });
  });
});

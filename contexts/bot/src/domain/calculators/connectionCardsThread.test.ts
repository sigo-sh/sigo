import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardsOf } from "@sigla/agent-tooling";

import { THREAD_CARDS } from "./__fixtures__/threadCardRegistry";

// 跨 context：connectors 的 Reconnect 卡（`connection.reconnect`）经核心的线程卡解码进线程（SIGLA-2393）。

describe("Reconnect 卡进线程卡", () => {
  const message = (card: unknown): UIMessage => ({
    id: "m1",
    role: "assistant",
    parts: [
      {
        type: "tool-google_calendar__list_events",
        toolCallId: "t1",
        state: "output-available",
        input: {},
        output: { error: "connection_unavailable", message: "x", cards: [card] },
      } as UIMessage["parts"][number],
    ],
  });

  it("形状对 → connection.reconnect 卡", () => {
    const card = {
      kind: "connection.reconnect",
      connectionId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
      connectorId: "google_calendar",
      title: "Google Calendar",
      alias: "work",
    };
    expect(threadCardsOf(message(card), THREAD_CARDS)).toEqual([card]);
  });

  it("形状不对（别名非法）→ 兜底卡", () => {
    expect(
      threadCardsOf(
        message({
          kind: "connection.reconnect",
          connectionId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
          connectorId: "google_calendar",
          title: "Google Calendar",
          alias: "Work Account",
        }),
        THREAD_CARDS,
      ),
    ).toEqual([
      { kind: "unknown", cardKind: "connection.reconnect", tool: "google_calendar__list_events" },
    ]);
  });
});

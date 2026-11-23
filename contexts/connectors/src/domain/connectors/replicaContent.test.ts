import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  REPLICA_CONTENT_PLACEHOLDER,
  STRIPPED_REPLICA_VERSION,
  withoutConnectorContent,
} from "./replicaContent";

// 本地副本不存 connector 内容（ADR-0299 §4，SIGLA-2398）。

describe("withoutConnectorContent", () => {
  it("connector tool part 只留状态与审批 id；HL / 文字原样；没有这类 part 回同一引用", () => {
    const message: UIMessage = {
      id: "m1",
      role: "assistant",
      parts: [
        { type: "text", text: "好的" },
        {
          type: "tool-google_calendar__get_event",
          toolCallId: "t1",
          state: "output-available",
          input: { eventId: "e" },
          output: { event: { title: "secret meeting", organizerEmail: "boss@x.example" } },
        },
        {
          type: "tool-google_calendar__create_event",
          toolCallId: "t2",
          state: "output-available",
          input: { title: "Gym" },
          output: {
            status: "awaiting_approval",
            approvalId: "a1",
            intent: { args: { title: "Gym" } },
          },
        },
        {
          type: "tool-google_calendar__list_events",
          toolCallId: "t3",
          state: "output-error",
          input: {},
          errorText: "boss@x.example",
        },
        {
          type: "tool-hl__get_positions",
          toolCallId: "t4",
          state: "output-available",
          input: {},
          output: { coin: "BTC" },
        },
      ] as UIMessage["parts"],
    };
    const stripped = withoutConnectorContent(message);
    expect(JSON.stringify(stripped)).not.toMatch(/secret meeting|boss@|Gym/);
    expect(stripped.parts[2]).toMatchObject({
      output: { status: "awaiting_approval", approvalId: "a1" },
      input: {},
    });
    expect(stripped.parts[3]).toMatchObject({ errorText: REPLICA_CONTENT_PLACEHOLDER });
    expect(stripped.parts[4]).toEqual(message.parts[4]);
    const plain: UIMessage = { id: "m2", role: "user", parts: [{ type: "text", text: "hi" }] };
    expect(withoutConnectorContent(plain)).toBe(plain);
  });
});

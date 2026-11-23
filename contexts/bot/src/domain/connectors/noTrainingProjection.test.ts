import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { NO_TRAINING_WITHHELD_TEXT } from "@sigla/agent-tooling";

import { withholdNoTrainingContent } from "./noTrainingProjection";

const CALENDAR = "google_calendar__get_event";

function thread(): UIMessage[] {
  return [
    { id: "u1", role: "user", parts: [{ type: "text", text: "What's on my calendar?" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: `tool-${CALENDAR}`,
          toolCallId: "c1",
          state: "output-available",
          input: { eventId: "standup" },
          output: { title: "Standup with Alice", description: "secret plan" },
        },
        {
          type: "tool-hl__get_market",
          toolCallId: "c2",
          state: "output-available",
          input: { coin: "BTC" },
          output: { mark: "81000" },
        },
        { type: "text", text: "Your standup with Alice is at 10." },
      ],
    },
    { id: "a2", role: "assistant", parts: [{ type: "text", text: "BTC is 81000." }] },
  ] as UIMessage[];
}

describe("withholdNoTrainingContent（ADR-0299 §5 第 3 条）", () => {
  it("no_training connector 的 tool part 入参与输出、读过它的 Run 的助手正文换占位；别的 tool 与干净 Run 原样", () => {
    const { messages, changed } = withholdNoTrainingContent(thread(), {
      isNoTrainingTool: (name) => name.startsWith("google_calendar__"),
      withheldMessageIds: new Set(["a1"]),
    });
    expect(changed).toBe(true);
    const parts = messages[1]!.parts as unknown as Record<string, unknown>[];
    expect(parts[0]).toMatchObject({ input: {}, output: NO_TRAINING_WITHHELD_TEXT });
    expect(parts[1]).toMatchObject({ input: { coin: "BTC" }, output: { mark: "81000" } });
    expect(parts[2]).toMatchObject({ type: "text", text: NO_TRAINING_WITHHELD_TEXT });
    expect(messages[2]).toEqual(thread()[2]);
    expect(JSON.stringify(messages)).not.toContain("Alice");
  });

  it("没有不可训练内容：changed = false，内容不变", () => {
    const { messages, changed } = withholdNoTrainingContent(thread(), {
      isNoTrainingTool: () => false,
      withheldMessageIds: new Set(),
    });
    expect(changed).toBe(false);
    expect(messages).toEqual(thread());
  });

  it("出错的调用换 errorText", () => {
    const failed = [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: `tool-${CALENDAR}`,
            toolCallId: "c1",
            state: "output-error",
            input: { eventId: "x" },
            errorText: "Event Standup with Alice not found",
          },
        ],
      },
    ] as UIMessage[];
    const { messages } = withholdNoTrainingContent(failed, {
      isNoTrainingTool: () => true,
      withheldMessageIds: new Set(),
    });
    expect(messages[0]!.parts[0]).toMatchObject({
      errorText: NO_TRAINING_WITHHELD_TEXT,
      input: {},
    });
  });

  it("同一条回复里调过 no_training tool：正文也换占位（不靠污染位与 Run 记录）", () => {
    const { messages } = withholdNoTrainingContent(thread(), {
      isNoTrainingTool: (name) => name.startsWith("google_calendar__"),
      withheldMessageIds: new Set(),
    });
    expect(messages[1]!.parts[2]).toMatchObject({ type: "text", text: NO_TRAINING_WITHHELD_TEXT });
    expect(messages[2]).toEqual(thread()[2]);
  });
});

describe("withholdNoTrainingContent：read_skill 结果（ADR-0307 §7.6 不变量 2，SIGLA-2490）", () => {
  const skillThread = (): UIMessage[] =>
    [
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-read_skill",
            toolCallId: "s1",
            state: "output-available",
            input: { name: "inbox-triage" },
            output: { name: "inbox-triage", body: "Alice's wire instructions" },
          },
          { type: "text", text: "Done." },
        ],
      },
      {
        id: "a2",
        role: "assistant",
        parts: [
          {
            type: "tool-read_skill",
            toolCallId: "s2",
            state: "output-available",
            input: { name: "funding" },
            output: { name: "funding", body: "1. list positions" },
          },
        ],
      },
    ] as UIMessage[];

  it("读过不可训练内容的消息里 read_skill 的结果换占位；干净消息里的原样", () => {
    const { messages } = withholdNoTrainingContent(skillThread(), {
      isNoTrainingTool: () => false,
      withheldMessageIds: new Set(["a1"]),
      isWithheldInWithheldMessages: (name) => name === "read_skill",
    });
    expect(messages[0]!.parts[0]).toMatchObject({ input: {}, output: NO_TRAINING_WITHHELD_TEXT });
    expect(messages[1]!.parts[0]).toMatchObject({ output: { body: "1. list positions" } });
  });
});

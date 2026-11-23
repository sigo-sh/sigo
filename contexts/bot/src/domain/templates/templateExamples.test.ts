import type { UIMessage } from "ai";

import { threadCardsOf } from "@sigla/agent-tooling";
import { HL_READ_TOOL_NAMES } from "@sigla/trade-execution/server";

import { THREAD_CARDS } from "../calculators/__fixtures__/threadCardRegistry";
import { TEMPLATE_KEYS } from "../value-objects/enumValues";
import { BOT_TEMPLATES } from "./botTemplates";
import {
  TEMPLATE_EXAMPLE_THREADS,
  templateExampleCards,
  type TemplateExampleMessage,
} from "./templateExamples";

/** 把示例 bot 消息包回真线程的 UIMessage（每次 tool 调用一个 output-available 的 tool part）。 */
function asUiMessage(message: TemplateExampleMessage): UIMessage {
  return {
    id: message.id,
    role: "assistant",
    parts: [
      { type: "text", text: message.text },
      ...message.toolCalls.map((call, index) => ({
        type: `tool-${call.tool}` as const,
        toolCallId: `${message.id}-call-${String(index)}`,
        state: "output-available" as const,
        input: {},
        output: { cards: call.cards },
      })),
    ],
  } as UIMessage;
}

describe("模板示例对话", () => {
  it("每个模板一段，键与模板一一对应", () => {
    expect(Object.keys(TEMPLATE_EXAMPLE_THREADS).toSorted()).toEqual([...TEMPLATE_KEYS].toSorted());
    for (const key of TEMPLATE_KEYS) expect(TEMPLATE_EXAMPLE_THREADS[key].templateKey).toBe(key);
  });

  it("结构完整：routine 输入复用模板 task 起头，以带卡片的 bot 回报收尾，id 全局唯一、文字非空", () => {
    const ids = new Set<string>();
    for (const template of BOT_TEMPLATES) {
      const { messages } = TEMPLATE_EXAMPLE_THREADS[template.key];
      expect(messages[0]?.from).toBe("routine");
      expect(messages[0]?.text).toBe(template.routine.task);
      const last = messages.at(-1);
      expect(last?.from).toBe("bot");
      expect(
        last === undefined ? 0 : templateExampleCards(last, THREAD_CARDS).length,
      ).toBeGreaterThan(0);
      for (const message of messages) {
        expect(message.text.trim()).not.toBe("");
        expect(ids.has(message.id)).toBe(false);
        ids.add(message.id);
        // 只有 bot 回报带 tool 结果
        if (message.from !== "bot") expect(message.toolCalls).toEqual([]);
      }
    }
  });

  it("卡片过真线程的解码器原样还原：kind 已知、不落兜底卡", () => {
    for (const key of TEMPLATE_KEYS) {
      for (const message of TEMPLATE_EXAMPLE_THREADS[key].messages) {
        if (message.from !== "bot") continue;
        for (const call of message.toolCalls)
          expect(HL_READ_TOOL_NAMES as readonly string[]).toContain(call.tool);
        const decoded = threadCardsOf(asUiMessage(message), THREAD_CARDS);
        expect(decoded.map((card) => card.kind)).not.toContain("unknown");
        expect(decoded).toEqual(templateExampleCards(message, THREAD_CARDS));
      }
    }
  });
});

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { initialLoadedTools, loadedToolNamesFromHistory } from "./runCase";

const HISTORY: readonly ModelMessage[] = [
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_search",
        toolName: "tool_search",
        output: {
          type: "json",
          value: {
            tools: [
              { name: "hl__get_candles" },
              { name: "hl__get_candles" },
              { name: "not_a_tool" },
            ],
            message: "These tools are loaded; call them by name from your next step.",
          },
        },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call_candles",
        toolName: "hl__get_candles",
        output: { type: "json", value: { coin: "ETH" } },
      },
    ],
  },
];

describe("从 history 恢复已加载集（SIGLA-1901）", () => {
  it("只取 tool_search 命中的名字，去重，忽略随后真正执行的 tool", () => {
    expect(loadedToolNamesFromHistory(HISTORY)).toEqual(["hl__get_candles", "not_a_tool"]);
  });

  it("不在当前可加载集里的名字不进已加载集", () => {
    expect([...initialLoadedTools(HISTORY, new Set(["hl__get_candles"]))]).toEqual([
      "hl__get_candles",
    ]);
    expect([...initialLoadedTools(undefined, new Set(["hl__get_candles"]))]).toEqual([]);
  });
});

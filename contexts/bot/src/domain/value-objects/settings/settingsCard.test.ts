// `core.settings` 卡（SIGLA-1934，ADR-0234 决策 3）的线程解码：合法 target 重建、未知 / 缺字段走兜底卡不抛、卡片 key 去重。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardKey, threadCardsOf } from "@sigla/agent-tooling";

import { THREAD_CARDS } from "../../calculators/__fixtures__/threadCardRegistry";
import { SETTINGS_TARGETS } from "./settingsTarget";

function settingsMessage(cards: unknown[]): UIMessage {
  return {
    id: "m",
    role: "assistant",
    parts: [
      {
        type: "tool-show_setting",
        toolCallId: "c1",
        state: "output-available",
        input: {},
        output: { cards },
      },
    ],
  } as UIMessage;
}

describe("core.settings 卡片（SIGLA-1934）", () => {
  it("每个合法 target 都按白名单字段重建（多余字段如 href 丢掉）", () => {
    for (const target of SETTINGS_TARGETS) {
      const cards = threadCardsOf(
        settingsMessage([{ kind: "core.settings", target, href: "https://evil.example" }]),
        THREAD_CARDS,
      );
      expect(cards).toEqual([{ kind: "core.settings", target }]);
      expect(cards.map((card) => threadCardKey(card, THREAD_CARDS.kinds))).toEqual([
        `core.settings:${target}`,
      ]);
    }
  });

  it("未知 target / 缺字段 / 非字符串 → 兜底卡，不抛（历史线程里的旧数据同样走这里）", () => {
    const cards = threadCardsOf(
      settingsMessage([
        { kind: "core.settings", target: "devices" },
        { kind: "core.settings" },
        { kind: "core.settings", target: 3 },
      ]),
      THREAD_CARDS,
    );
    // 三张都解码失败 → 同一 key 的兜底卡去重成一张
    expect(cards).toEqual([{ kind: "unknown", cardKind: "core.settings", tool: "show_setting" }]);
  });

  it("同一 target 重复出现只留第一张", () => {
    const cards = threadCardsOf(
      settingsMessage([
        { kind: "core.settings", target: "bot.models" },
        { kind: "core.settings", target: "bot.models" },
        { kind: "core.settings", target: "security" },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      { kind: "core.settings", target: "bot.models" },
      { kind: "core.settings", target: "security" },
    ]);
  });
});

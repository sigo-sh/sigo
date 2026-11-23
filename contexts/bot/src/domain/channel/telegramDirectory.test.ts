// 主聊天的 bot 列表（SIGLA-2468，ADR-0306 §4）：每个 bot 一行，名字是它私聊 topic 的链接 `https://t.me/<bot>/<message_thread_id>`。
import { describe, expect, it } from "vitest";

import {
  isTelegramDirectoryCommand,
  telegramBotDirectory,
  telegramTopicLink,
} from "./telegramDirectory";

describe("telegramTopicLink", () => {
  it("私聊 topic 链接 = https://t.me/<bot 用户名>/<message_thread_id>", () => {
    expect(telegramTopicLink("sigla_test_bot", 501)).toBe("https://t.me/sigla_test_bot/501");
  });
});

describe("telegramBotDirectory", () => {
  it("每个 bot 一行，名字上挂 topic 链接（text_link，UTF-16 offset）", () => {
    const directory = telegramBotDirectory("sigla_test_bot", [
      { name: "Scout", messageThreadId: 501 },
      { name: "对冲🐻", messageThreadId: 502 },
    ]);
    expect(directory.text).toBe("Your bots — tap one to open its topic:\n• Scout\n• 对冲🐻");
    expect(directory.entities).toEqual([
      { type: "text_link", offset: 41, length: 5, url: "https://t.me/sigla_test_bot/501" },
      { type: "text_link", offset: 49, length: 4, url: "https://t.me/sigla_test_bot/502" },
    ]);
  });

  it("还没有 topic 的 bot 只列名字、不挂链接", () => {
    const directory = telegramBotDirectory("sigla_test_bot", [
      { name: "Scout", messageThreadId: null },
    ]);
    expect(directory.text).toBe("Your bots — tap one to open its topic:\n• Scout");
    expect(directory.entities).toEqual([]);
  });

  it("一个 bot 都没有 → 提示去 App 建", () => {
    expect(telegramBotDirectory("sigla_test_bot", [])).toEqual({
      text: "You don't have any bots yet. Create one in the Sigla app and its topic will show up here.",
      entities: [],
    });
  });
});

describe("isTelegramDirectoryCommand", () => {
  it("/help、不带载荷或载荷不合法的 /start（可带 @bot 后缀）是列表命令", () => {
    for (const text of [
      "/help",
      "/start",
      " /start ",
      "/help@sigla_test_bot",
      "/start@sigla_test_bot",
      "/start not-a-payload",
    ]) {
      expect(isTelegramDirectoryCommand(text)).toBe(true);
    }
  });

  it("别的文本、别的命令不是", () => {
    for (const text of ["help", "/helpme", "/stop", "what's /help?", "/starter"]) {
      expect(isTelegramDirectoryCommand(text)).toBe(false);
    }
  });
});

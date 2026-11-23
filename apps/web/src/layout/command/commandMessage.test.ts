import { describe, expect, it } from "vitest";

import { parseMessageCommand } from "./useCommandMessage";

describe("⌘K Message @x（SIGLA-2140）", () => {
  it("只认 message @handle / message handle", () => {
    expect(parseMessageCommand("Message @alice")).toEqual({ handle: "alice" });
    expect(parseMessageCommand("  message bob  ")).toEqual({ handle: "bob" });
    expect(parseMessageCommand("Message @alice-1_2")).toEqual({ handle: "alice-1_2" });
  });

  it("其它输入不抢交易员 / 页面搜索", () => {
    expect(parseMessageCommand("alice")).toBeNull();
    expect(parseMessageCommand("Message")).toBeNull();
    expect(parseMessageCommand("Message @")).toBeNull();
    expect(parseMessageCommand("ask bot: message @alice")).toBeNull();
  });
});

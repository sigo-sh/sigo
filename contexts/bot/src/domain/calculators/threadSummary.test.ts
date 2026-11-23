import { describe, expect, it } from "vitest";

import {
  isBotUnread,
  latestTextSegment,
  MESSAGE_PREVIEW_MAX_LENGTH,
  messagePreview,
} from "./threadSummary";

describe("bot 列表的线程摘要", () => {
  it("预览：文字段拼接后折叠空白、去首尾空白", () => {
    expect(messagePreview(["  BTC 资金费率\n\n 转正了，", "\t注意 多头拥挤  "])).toBe(
      "BTC 资金费率 转正了， 注意 多头拥挤",
    );
  });

  it("预览：没有文字（纯工具卡 / 提议卡）→ null", () => {
    expect(messagePreview([])).toBeNull();
    expect(messagePreview(["", " \n "])).toBeNull();
  });

  it("预览：超过上限按字符截断、末位换省略号（总长仍 ≤ 上限），不切开代理对", () => {
    expect(MESSAGE_PREVIEW_MAX_LENGTH).toBe(140);
    const exact = "a".repeat(140);
    expect(messagePreview([exact])).toBe(exact);
    expect(messagePreview([`${"🚀".repeat(139)}xy`])).toBe(`${"🚀".repeat(139)}…`);
  });

  it("取预览的文字段：最后一个 tool part 之后的那段；之后没有文字则往前找最近一段有文字的", () => {
    const text = (value: string) => ({ type: "text", text: value });
    const tool = { type: "tool-save_profile_entry" };
    // 确认卡续跑写进同一条消息：预览要的是卡之后的新回复，不是卡前那句
    expect(
      latestTextSegment([text("我建议记下这条："), tool, { type: "step-start" }, text("已记下。")]),
    ).toEqual(["已记下。"]);
    // 卡还挂着：卡后没有文字 → 卡前那段
    expect(latestTextSegment([text("我建议记下这条："), tool])).toEqual(["我建议记下这条："]);
    expect(latestTextSegment([text("a"), text("b"), { type: "dynamic-tool" }, text(" ")])).toEqual([
      "a",
      "b",
    ]);
    expect(latestTextSegment([tool])).toEqual([]);
  });

  it("未读：最后一条 assistant 消息晚于已读游标；从未读过且有 assistant 消息 → 未读", () => {
    const at = "2026-10-26T08:00:00.000Z";
    expect(isBotUnread({ lastAssistantMessageAt: null, lastReadAt: null })).toBe(false);
    expect(isBotUnread({ lastAssistantMessageAt: at, lastReadAt: null })).toBe(true);
    expect(isBotUnread({ lastAssistantMessageAt: at, lastReadAt: at })).toBe(false);
    expect(
      isBotUnread({ lastAssistantMessageAt: at, lastReadAt: "2026-10-26T07:59:59.999Z" }),
    ).toBe(true);
    expect(
      isBotUnread({ lastAssistantMessageAt: at, lastReadAt: "2026-10-26T08:00:00.001Z" }),
    ).toBe(false);
  });
});

// Bot 投影契约（ADR-0365 §2 / §7，SIG-247）：文字与卡片按 part 原序交替、流式态与未闭合 `**` 补全、拒收尾、
// 操作词表（复制 / 存为技能）与未读规则。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import {
  BOT_CHAT_UNREAD_RULE,
  botChatActionsOf,
  botChatMessageKindOf,
  botChatMessagesOf,
  type BotChatViewContext,
} from "./chatView";

function message(
  parts: readonly unknown[],
  options: {
    readonly id?: string;
    readonly role?: UIMessage["role"];
    readonly createdAt?: string;
  } = {},
): UIMessage {
  return {
    id: options.id ?? "m1",
    role: options.role ?? "assistant",
    parts: parts as UIMessage["parts"],
    ...(options.createdAt === undefined ? {} : { metadata: { createdAt: options.createdAt } }),
  };
}

const textPart = (text: string) => ({ type: "text", text });
const toolPart = (toolCallId: string) => ({
  type: "tool-demo",
  toolCallId,
  state: "output-available",
  input: {},
  output: {},
});

const NOW = Date.parse("2026-11-21T10:00:00.000Z");
const baseContext: BotChatViewContext = { selfId: "u1", nowMs: NOW };

describe("botChatMessageOf · 有序内容块", () => {
  it("文字与卡片按 part 原序交替；文字块按受限 markdown 解析", () => {
    const [view] = botChatMessagesOf(
      [message([textPart("first **bold**"), toolPart("t1"), textPart("after the tool")])],
      {
        ...baseContext,
        partCardsOf: (source) =>
          source.parts.map((part) =>
            part.type === "tool-demo" ? [{ kind: "bot/demo", payload: { toolCallId: "t1" } }] : [],
          ),
      },
    );
    expect(view?.content.map((block) => block.type)).toEqual(["text", "card", "text"]);
    expect(view?.content[0]).toMatchObject({
      type: "text",
      text: [
        {
          kind: "paragraph",
          inlines: [
            { kind: "text", text: "first " },
            { kind: "bold", text: "bold" },
          ],
        },
      ],
    });
    expect(view?.content[1]).toEqual({
      type: "card",
      kind: "bot/demo",
      payload: { toolCallId: "t1" },
    });
    expect(view?.content[2]).toMatchObject({
      type: "text",
      text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "after the tool" }] }],
    });
  });

  it("在途 assistant → status: streaming（其余 sent）；流式中临时补全未闭合 **", () => {
    const [view] = botChatMessagesOf([message([textPart("hello **wor")], { id: "live" })], {
      ...baseContext,
      streamingId: "live",
    });
    expect(view?.status).toBe("streaming");
    expect(view?.content[0]).toMatchObject({
      type: "text",
      text: [
        {
          kind: "paragraph",
          inlines: [
            { kind: "text", text: "hello " },
            { kind: "bold", text: "wor" },
          ],
        },
      ],
    });

    const [settled] = botChatMessagesOf([message([textPart("hello")])], baseContext);
    expect(settled?.status).toBe("sent");
  });

  it("白名单 URL 成 link entity，其余原样", () => {
    const [view] = botChatMessagesOf(
      [message([textPart("see https://good.example/a and https://evil.example/b")])],
      { ...baseContext, allowedLinksOf: () => new Set(["https://good.example/a"]) },
    );
    const block = view?.content[0];
    if (block?.type !== "text") throw new Error("expected text block");
    const inlines = block.text[0]?.kind === "paragraph" ? block.text[0].inlines : [];
    expect(inlines.filter((inline) => inline.kind === "entity")).toEqual([
      {
        kind: "entity",
        text: "https://good.example/a",
        entity: {
          kind: "link",
          start: expect.any(Number),
          end: expect.any(Number),
          href: "https://good.example/a",
        },
      },
    ]);
  });

  it("用户消息纯文本（不解析 markdown），author 是本人", () => {
    const [user] = botChatMessagesOf(
      [message([textPart("**not bold**")], { id: "u", role: "user" })],
      baseContext,
    );
    expect(user?.author).toEqual({ kind: "human", id: "u1" });
    expect(user?.content[0]).toMatchObject({
      type: "text",
      text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "**not bold**" }] }],
    });
  });

  it("消息种类：desktop_command / routine / user / bot", () => {
    expect(botChatMessageKindOf(message([], { role: "user" }))).toBe("user");
    expect(
      botChatMessageKindOf({
        ...message([], { role: "user" }),
        metadata: { routine: { routineId: "r1", hits: null, delivery: null } },
      }),
    ).toBe("routine");
    expect(
      botChatMessageKindOf({
        ...message([], { role: "user" }),
        metadata: {
          desktopCommand: { commandId: "c", nodeId: "n", summary: "x", state: "exited" },
        },
      }),
    ).toBe("desktop_command");
    expect(botChatMessageKindOf(message([]))).toBe("bot");
  });

  it("拒收尾：dropRejectedTail 去掉服务端没落库的乐观尾巴", () => {
    const messages = [
      message([textPart("answer")], { id: "a" }),
      message([textPart("rejected")], { id: "u", role: "user" }),
    ];
    expect(botChatMessagesOf(messages, baseContext).map((entry) => entry.id)).toEqual(["a", "u"]);
    expect(
      botChatMessagesOf(messages, { ...baseContext, dropRejectedTail: true }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a"]);
  });
});

describe("botChatActionsOf · 操作词表", () => {
  const [view] = botChatMessagesOf([message([textPart("hello")], { id: "a" })], baseContext);

  it("bot 有正文 → 复制 + 回复 + 表情回应；开了 skill 写入 → 再加存为技能（SIG-250）", () => {
    expect(view).toBeDefined();
    expect(botChatActionsOf(view!, { canSaveAsSkill: false, nowMs: NOW })).toEqual([
      "copy",
      "reply",
      "react",
    ]);
    expect(botChatActionsOf(view!, { canSaveAsSkill: true, nowMs: NOW })).toEqual([
      "copy",
      "reply",
      "react",
      "save-skill",
    ]);
  });

  it("用户消息：15 分钟内可编辑、随时可撤回；过期只剩回复 + 撤回（不能复制 / 表情回应）", () => {
    const [user] = botChatMessagesOf(
      [
        message([textPart("hi")], {
          id: "u",
          role: "user",
          createdAt: "2026-11-21T09:50:00.000Z",
        }),
      ],
      baseContext,
    );
    expect(botChatActionsOf(user!, { canSaveAsSkill: true, nowMs: NOW })).toEqual([
      "reply",
      "edit",
      "remove",
    ]);
    const [old] = botChatMessagesOf(
      [
        message([textPart("hi")], {
          id: "u",
          role: "user",
          createdAt: "2026-11-21T09:40:00.000Z",
        }),
      ],
      baseContext,
    );
    expect(botChatActionsOf(old!, { canSaveAsSkill: true, nowMs: NOW })).toEqual([
      "reply",
      "remove",
    ]);
  });

  it("流式中 / 墓碑不出操作；编辑后的消息带 Edited、撤回的墓碑不带内容与表情", () => {
    const [streaming] = botChatMessagesOf([message([textPart("hi")], { id: "s" })], {
      ...baseContext,
      streamingId: "s",
    });
    expect(botChatActionsOf(streaming!, { canSaveAsSkill: true, nowMs: NOW })).toEqual([]);

    const editedMessage = {
      ...message([textPart("new")], { id: "u", role: "user" }),
      metadata: { editedAt: "2026-11-21T09:59:00.000Z" },
    };
    const [edited] = botChatMessagesOf([editedMessage], baseContext);
    expect(edited?.edited).toBe(true);
    expect(edited?.removed).toBeNull();

    const removedMessage = {
      ...message([], { id: "u", role: "user" }),
      metadata: { removed: "author" },
    };
    const [gone] = botChatMessagesOf([removedMessage], baseContext);
    expect(gone).toMatchObject({ content: [], reactions: [], removed: "author" });
    expect(botChatActionsOf(gone!, { canSaveAsSkill: true, nowMs: NOW })).toEqual([]);
  });
});

describe("BOT_CHAT_UNREAD_RULE", () => {
  const [bot] = botChatMessagesOf(
    [message([textPart("hi")], { createdAt: "2026-11-21T10:00:00.000Z" })],
    baseContext,
  );
  const [human] = botChatMessagesOf(
    [message([textPart("hi")], { id: "u", role: "user", createdAt: "2026-11-21T10:00:00.000Z" })],
    baseContext,
  );

  it("只算 bot 产出；有分界按 ISO 串比较，无时刻按已读", () => {
    expect(BOT_CHAT_UNREAD_RULE.isInbound(bot!)).toBe(true);
    expect(BOT_CHAT_UNREAD_RULE.isInbound(human!)).toBe(false);
    expect(BOT_CHAT_UNREAD_RULE.isUnread(bot!, "2026-11-21T09:00:00.000Z")).toBe(true);
    expect(BOT_CHAT_UNREAD_RULE.isUnread(bot!, "2026-11-21T11:00:00.000Z")).toBe(false);
    const [noClock] = botChatMessagesOf([message([textPart("hi")])], baseContext);
    expect(BOT_CHAT_UNREAD_RULE.isUnread(noClock!, "2026-11-21T09:00:00.000Z")).toBe(false);
  });
});

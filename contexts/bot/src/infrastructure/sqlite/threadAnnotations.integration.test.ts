import { seedBot, setup } from "./__fixtures__/ownerDbHarness";

describe("ThreadReplyRepository（SIG-250 回复引用快照）", () => {
  it("发送时写一次、按消息 id 读回；重发同一个 id 保留首次快照", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    repos.threadReplies.save(scout.botId, {
      messageId: "u1",
      replyToMessageId: "a1",
      author: "bot",
      excerpt: "vault APR is 12%",
    });
    advance(1_000);
    // 同一个 id 重发（客户端重试）：不换快照
    repos.threadReplies.save(scout.botId, {
      messageId: "u1",
      replyToMessageId: "a1",
      author: "bot",
      excerpt: "forged replacement",
    });
    repos.threadReplies.save(scout.botId, {
      messageId: "u2",
      replyToMessageId: "u1",
      author: "human",
      excerpt: "and fees?",
    });

    const replies = repos.threadReplies.of(scout.botId, ["u1", "u2", "a1"]);
    expect(replies.size).toBe(2);
    expect(replies.get("u1")).toMatchObject({
      replyToMessageId: "a1",
      author: "bot",
      excerpt: "vault APR is 12%",
      createdAt: "2026-10-24T08:00:00.000Z",
      nonce: expect.any(String),
    });
    expect(replies.get("u2")).toMatchObject({ replyToMessageId: "u1", author: "human" });
    expect(replies.get("u1")?.nonce).not.toBe(replies.get("u2")?.nonce);
    expect(repos.threadReplies.of(scout.botId, [])).toEqual(new Map());
  });
});

describe("ThreadOverrideRepository（SIG-256 编辑 / 撤回覆写）", () => {
  it("编辑按消息 id 覆盖正文、多次编辑留最后一次；撤回后正文清空；别的 bot 不串", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);

    expect(repos.threadOverrides.edit(scout.botId, "u1", "first")).toEqual({
      ok: true,
      record: {
        messageId: "u1",
        body: "first",
        editedAt: "2026-10-24T08:00:00.000Z",
        removedAt: null,
      },
    });
    advance(1_000);
    expect(repos.threadOverrides.edit(scout.botId, "u1", "second")).toMatchObject({
      ok: true,
      record: { body: "second", editedAt: "2026-10-24T08:00:01.000Z" },
    });
    repos.threadOverrides.edit(other.botId, "u1", "elsewhere");

    expect([...repos.threadOverrides.of(scout.botId, ["u1"])]).toEqual([
      [
        "u1",
        {
          messageId: "u1",
          body: "second",
          editedAt: "2026-10-24T08:00:01.000Z",
          removedAt: null,
        },
      ],
    ]);
    expect(repos.threadOverrides.of(scout.botId, [])).toEqual(new Map());

    advance(1_000);
    expect(repos.threadOverrides.remove(scout.botId, "u1")).toEqual({
      ok: true,
      record: {
        messageId: "u1",
        body: null,
        editedAt: "2026-10-24T08:00:01.000Z",
        removedAt: "2026-10-24T08:00:02.000Z",
      },
    });
    expect(repos.threadOverrides.of(scout.botId, ["u1"]).get("u1")).toMatchObject({
      body: null,
      removedAt: "2026-10-24T08:00:02.000Z",
    });
  });

  it("墓碑不可逆：已撤回的消息再编辑 / 再撤回都回 already_removed、不改库", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    repos.threadOverrides.edit(scout.botId, "u1", "before");
    repos.threadOverrides.remove(scout.botId, "u1");

    advance(1_000);
    expect(repos.threadOverrides.edit(scout.botId, "u1", "again")).toEqual({
      ok: false,
      error: "already_removed",
    });
    expect(repos.threadOverrides.remove(scout.botId, "u1")).toEqual({
      ok: false,
      error: "already_removed",
    });
    expect(repos.threadOverrides.of(scout.botId, ["u1"]).get("u1")).toMatchObject({
      body: null,
      editedAt: "2026-10-24T08:00:00.000Z",
      removedAt: "2026-10-24T08:00:00.000Z",
    });
  });
});

describe("ThreadReactionRepository（SIG-250 表情回应）", () => {
  it("加 / 取消同款幂等切换；按消息聚合，别的消息 / bot 不串", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);

    expect(repos.threadReactions.toggle(scout.botId, "a1", "👍")).toEqual({
      ok: true,
      active: true,
      reactions: [{ emoji: "👍", count: 1, mine: true }],
    });
    expect(repos.threadReactions.toggle(scout.botId, "a1", "❤️")).toMatchObject({
      ok: true,
      active: true,
      reactions: [
        { emoji: "👍", count: 1, mine: true },
        { emoji: "❤️", count: 1, mine: true },
      ],
    });
    expect(repos.threadReactions.toggle(scout.botId, "a1", "👍")).toMatchObject({
      ok: true,
      active: false,
      reactions: [{ emoji: "❤️", count: 1, mine: true }],
    });
    repos.threadReactions.toggle(scout.botId, "a2", "👍");
    repos.threadReactions.toggle(other.botId, "a1", "👍");

    expect([...repos.threadReactions.of(scout.botId, ["a1", "a2"])]).toEqual([
      ["a1", ["❤️"]],
      ["a2", ["👍"]],
    ]);
    expect(repos.threadReactions.of(scout.botId, [])).toEqual(new Map());
  });

  it("一条消息至多 20 种表情：第 21 种回 reaction_limit、不落库", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    for (let i = 0; i < 20; i += 1) {
      expect(repos.threadReactions.toggle(scout.botId, "a1", `e${String(i)}`).ok).toBe(true);
    }
    expect(repos.threadReactions.toggle(scout.botId, "a1", "e20")).toEqual({
      ok: false,
      error: "reaction_limit",
    });
    expect(repos.threadReactions.of(scout.botId, ["a1"]).get("a1")).toHaveLength(20);
  });
});

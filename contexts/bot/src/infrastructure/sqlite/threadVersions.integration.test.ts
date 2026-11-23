import { seedBot, setup } from "./__fixtures__/ownerDbHarness";

describe("ThreadVersionRepository（SIGLA-1896 线程版本号）", () => {
  it("没 bump 过 → 头 0 / 0、没有变更", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    expect(repos.threadVersions.head(scout.botId)).toEqual({ version: 0, resetVersion: 0 });
    expect(repos.threadVersions.changedSince(scout.botId, 0, 50)).toEqual([]);
  });

  it("每次 bump 计数器 +1，涉及的消息升到新版本；按版本先后列出大于游标的、受 limit 约束", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);
    expect(repos.threadVersions.bump(scout.botId, ["u1"], "projection")).toBe(1);
    expect(repos.threadVersions.bump(scout.botId, ["a1", "u1"], "projection")).toBe(2);
    expect(repos.threadVersions.bump(scout.botId, ["a2"], "projection")).toBe(3);
    // 同一次里重复的 id 不重复计
    expect(repos.threadVersions.bump(scout.botId, ["a1", "a1"], "projection")).toBe(4);
    repos.threadVersions.bump(other.botId, ["x"], "projection");

    expect(repos.threadVersions.head(scout.botId)).toEqual({ version: 4, resetVersion: 0 });
    expect(repos.threadVersions.changedSince(scout.botId, 0, 50)).toEqual(["u1", "a2", "a1"]);
    expect(repos.threadVersions.changedSince(scout.botId, 2, 50)).toEqual(["a2", "a1"]);
    expect(repos.threadVersions.changedSince(scout.botId, 0, 1)).toEqual(["u1"]);
    expect(repos.threadVersions.changedSince(scout.botId, 4, 50)).toEqual([]);
  });

  it("空 bump 不动计数器；markReset 计数器 +1 并记重置点", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    repos.threadVersions.bump(scout.botId, ["u1"], "projection");
    expect(repos.threadVersions.bump(scout.botId, [], "projection")).toBe(1);
    expect(repos.threadVersions.markReset(scout.botId)).toBe(2);
    expect(repos.threadVersions.head(scout.botId)).toEqual({ version: 2, resetVersion: 2 });
  });

  it("Think 落盘首次插入记下进线程时刻、之后不改；投影来源插入的行没有时刻（SIGLA-1897）", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    repos.threadVersions.bump(scout.botId, ["u1"], "think");
    advance(1000);
    repos.threadVersions.bump(scout.botId, ["u1", "a1"], "think");
    repos.threadVersions.bump(scout.botId, ["old"], "projection");
    expect(repos.threadVersions.createdAtOf(scout.botId, ["u1", "a1", "old", "missing"])).toEqual(
      new Map([
        ["u1", "2026-10-24T08:00:00.000Z"],
        ["a1", "2026-10-24T08:00:01.000Z"],
      ]),
    );
    expect(repos.threadVersions.createdAtOf(scout.botId, [])).toEqual(new Map());
  });

  it("删 bot 级联清掉版本头与版本行", () => {
    const { repos, storage } = setup();
    const scout = seedBot(repos);
    repos.threadVersions.bump(scout.botId, ["u1"], "projection");
    repos.bots.delete(scout.botId);
    expect(storage.sql.exec("SELECT COUNT(*) AS n FROM bot_thread_versions").one()).toEqual({
      n: 0,
    });
    expect(storage.sql.exec("SELECT COUNT(*) AS n FROM bot_thread_heads").one()).toEqual({ n: 0 });
  });
});

describe("RunRepository.listByMessages（Run 摘要投影的原料）", () => {
  it("首 / 尾消息 id 命中的 Run，只看本 bot", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);
    const base = {
      source: "user" as const,
      routineId: null,
      modelSlot: "chat" as const,
      modelAccess: "byok" as const,
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
      hits: null,
    };
    const first = repos.runs.start({ ...base, botId: scout.botId, firstMessageId: "u1" });
    repos.runs.finish(first.runId, { status: "succeeded", lastMessageId: "a1" });
    const second = repos.runs.start({ ...base, botId: scout.botId, firstMessageId: "u2" });
    repos.runs.start({ ...base, botId: other.botId, firstMessageId: "u1" });

    expect(
      repos.runs
        .listByMessages(scout.botId, ["a1", "u2", "nope"])
        .map((run) => run.runId)
        .sort(),
    ).toEqual([first.runId, second.runId].sort());
    expect(repos.runs.listByMessages(scout.botId, [])).toEqual([]);
  });
});

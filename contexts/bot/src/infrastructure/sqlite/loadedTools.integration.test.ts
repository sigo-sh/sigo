import { seedBot, setup } from "./__fixtures__/ownerDbHarness";

describe("LoadedToolRepository（SIGLA-1825；限额 + LRU 见 SIGLA-2388）", () => {
  it("按 bot 隔离；重复加入不重复、不丢已有，按首次加载先后", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);
    expect(repos.loadedTools.list(scout.botId)).toEqual([]);

    repos.loadedTools.apply(scout.botId, { add: ["hl__get_candles"], remove: [] });
    advance(1000);
    repos.loadedTools.apply(scout.botId, {
      add: ["hl__get_trade_history", "hl__get_candles"],
      remove: [],
    });
    repos.loadedTools.apply(scout.botId, { add: [], remove: [] });

    expect(repos.loadedTools.list(scout.botId)).toEqual([
      "hl__get_candles",
      "hl__get_trade_history",
    ]);
    expect(repos.loadedTools.list(other.botId)).toEqual([]);
  });

  it("apply 同一事务里移出与加入；touch 记最后一次调用，不在集里的不动", () => {
    const { repos, advance, now } = setup();
    const scout = seedBot(repos);
    repos.loadedTools.apply(scout.botId, {
      add: ["hl__get_candles", "hl__get_trader"],
      remove: [],
    });
    const loadedAt = new Date(now()).toISOString();
    advance(5000);
    repos.loadedTools.touch(scout.botId, "hl__get_candles");
    repos.loadedTools.touch(scout.botId, "web_search");
    const usedAt = new Date(now()).toISOString();

    expect(repos.loadedTools.entries(scout.botId)).toEqual([
      { tool: "hl__get_candles", loadedAt, lastUsedAt: usedAt },
      { tool: "hl__get_trader", loadedAt, lastUsedAt: null },
    ]);

    repos.loadedTools.apply(scout.botId, {
      add: ["hl__get_leaderboard"],
      remove: ["hl__get_trader"],
    });
    expect(repos.loadedTools.list(scout.botId)).toEqual(["hl__get_candles", "hl__get_leaderboard"]);
  });

  it("删 bot 级联清掉它的已加载集", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    repos.loadedTools.apply(scout.botId, { add: ["hl__get_candles"], remove: [] });
    repos.bots.delete(scout.botId);
    expect(repos.loadedTools.list(scout.botId)).toEqual([]);
  });
});

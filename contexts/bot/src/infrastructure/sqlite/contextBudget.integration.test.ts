import { seedBot, setup } from "./__fixtures__/ownerDbHarness";

describe("ContextBudgetRepository（SIGLA-2006 anchor 与溢出标记）", () => {
  const anchor = {
    promptTokens: 21_000,
    estimateTokens: 4_800,
    provider: "deepseek",
    modelId: "deepseek-flash",
  } as const;

  it("没写过 → 没有 anchor、没有标记；anchor 覆盖写，按 bot 隔离", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    const other = seedBot(repos);
    expect(repos.contextBudget.anchor(scout.botId)).toBeNull();
    expect(repos.contextBudget.overflowMarkedAt(scout.botId)).toBeNull();

    repos.contextBudget.recordAnchor(scout.botId, "run-1", anchor);
    repos.contextBudget.recordAnchor(scout.botId, "run-2", {
      ...anchor,
      promptTokens: 30_000,
      modelId: "deepseek-v4-pro",
    });
    expect(repos.contextBudget.anchor(scout.botId)).toEqual({
      ...anchor,
      promptTokens: 30_000,
      modelId: "deepseek-v4-pro",
    });
    expect(repos.contextBudget.anchor(other.botId)).toBeNull();
  });

  it("溢出标记保留最早一次，不动 anchor；只有标记时 anchor 仍为空", () => {
    const { repos, advance } = setup();
    const scout = seedBot(repos);
    const fresh = seedBot(repos);
    repos.contextBudget.recordAnchor(scout.botId, "run-1", anchor);
    repos.contextBudget.markOverflow(scout.botId);
    const first = repos.contextBudget.overflowMarkedAt(scout.botId);
    advance(60_000);
    repos.contextBudget.markOverflow(scout.botId);
    expect(repos.contextBudget.overflowMarkedAt(scout.botId)).toBe(first);
    expect(first).not.toBeNull();
    expect(repos.contextBudget.anchor(scout.botId)).toEqual(anchor);

    repos.contextBudget.markOverflow(fresh.botId);
    expect(repos.contextBudget.anchor(fresh.botId)).toBeNull();
    expect(repos.contextBudget.overflowMarkedAt(fresh.botId)).not.toBeNull();
  });

  it("删 bot 级联清掉", () => {
    const { repos } = setup();
    const scout = seedBot(repos);
    repos.contextBudget.recordAnchor(scout.botId, "run-1", anchor);
    repos.bots.delete(scout.botId);
    expect(repos.contextBudget.anchor(scout.botId)).toBeNull();
  });
});

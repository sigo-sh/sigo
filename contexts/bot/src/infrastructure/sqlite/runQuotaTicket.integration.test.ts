import { CONDITION, seedBot, setup } from "./__fixtures__/ownerDbHarness";

describe("RunRepository", () => {
  const hits = [
    {
      conditionIndex: 0,
      kind: "margin_ratio" as const,
      coin: null,
      observed: "0.8123",
      threshold: "0.8",
      checkedAt: "2026-10-24T08:00:00.000Z",
      dataTime: "2026-10-24T07:59:58.000Z",
    },
  ];

  it("start → addUsage → appendToolCall → finish 全链路；花费按十进制字符串累计", () => {
    const { repos, advance } = setup();
    const bot = seedBot(repos);
    const run = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "anthropic",
      modelId: "claude-sonnet",
      hits: null,
      firstMessageId: "m1",
    });
    expect(run).toMatchObject({
      status: "running",
      inputTokens: 0,
      costEstimateUsd: null,
      planAllowanceUsd: null,
      readUntrusted: false,
    });

    repos.runs.addUsage(run.runId, {
      inputTokens: 1000,
      outputTokens: 200,
      cachedTokens: 50,
      costEstimateUsd: "0.1",
      planAllowanceUsd: null,
    });
    repos.runs.addUsage(run.runId, {
      inputTokens: 500,
      outputTokens: 100,
      cachedTokens: 0,
      costEstimateUsd: "0.2",
      planAllowanceUsd: null,
    });
    repos.runs.addUsage(run.runId, {
      inputTokens: 1,
      outputTokens: 1,
      cachedTokens: 0,
      costEstimateUsd: null,
      planAllowanceUsd: null,
    });
    repos.runs.appendToolCall(
      {
        runId: run.runId,
        tool: "web_search",
        ok: true,
        errorCode: null,
        durationMs: 300,
        hlWeight: 0,
        sourceUrls: ["https://a.example"],
      },
      { isSearch: true, taintSources: [{ kind: "web", ref: "example.com" }] },
    );
    repos.runs.appendToolCall(
      {
        runId: run.runId,
        tool: "hl__get_markets",
        ok: false,
        errorCode: "upstream_error",
        durationMs: 20,
        hlWeight: 20,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [] },
    );
    advance(5000);
    repos.runs.finish(run.runId, { status: "succeeded", lastMessageId: "m9" });

    expect(repos.runs.get(run.runId)).toMatchObject({
      status: "succeeded",
      failureReason: null,
      finishedAt: "2026-10-24T08:00:05.000Z",
      inputTokens: 1501,
      outputTokens: 301,
      cachedTokens: 50,
      // 0.1 + 0.2 用 Number 会得 0.30000000000000004。
      costEstimateUsd: "0.3",
      toolCallCount: 2,
      searchCount: 1,
      readUntrusted: true,
      firstMessageId: "m1",
      lastMessageId: "m9",
    });
    expect(
      repos.runs.listToolCalls(run.runId).map((c) => [c.seq, c.tool, c.ok, c.sourceUrls]),
    ).toEqual([
      [1, "web_search", true, ["https://a.example"]],
      [2, "hl__get_markets", false, null],
    ]);
    // 运行详情列表：同一窗口的明细一次读出，按 Run 分组。
    expect(
      repos.runs
        .listToolCallsForBotRuns(bot.botId, 10)
        .get(run.runId)
        ?.map((c) => [c.seq, c.tool, c.hlWeight]),
    ).toEqual([
      [1, "web_search", 0],
      [2, "hl__get_markets", 20],
    ]);
  });

  it("不占预算的调用（tool_search）落明细但不计 tool_call_count；按 tool 名数本 Run 的调用", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const run = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });
    const call = (tool: string) => ({
      runId: run.runId,
      tool,
      ok: true,
      errorCode: null,
      durationMs: 1,
      hlWeight: 0,
      sourceUrls: null,
    });
    repos.runs.appendToolCall(call("tool_search"), {
      isSearch: false,
      taintSources: [],
      countsTowardBudget: false,
    });
    repos.runs.appendToolCall(call("tool_search"), {
      isSearch: false,
      taintSources: [],
      countsTowardBudget: false,
    });
    repos.runs.appendToolCall(call("hl__get_candles"), { isSearch: false, taintSources: [] });

    expect(repos.runs.get(run.runId)?.toolCallCount).toBe(1);
    expect(repos.runs.listToolCalls(run.runId).map((c) => c.tool)).toEqual([
      "tool_search",
      "tool_search",
      "hl__get_candles",
    ]);
    expect(repos.runs.countToolCalls(run.runId, "tool_search")).toBe(2);
    expect(repos.runs.countToolCalls(run.runId, "web_search")).toBe(0);
  });

  it("持久污染位（v27）：新 Run 记干净；上下文判污染 / 读网页都并入且只增不减；污染 Run 的回复进传递集", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const start = (firstMessageId: string) =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "deepseek",
        modelId: "deepseek-flash",
        hits: null,
        firstMessageId,
      });
    const finish = (runId: string, lastMessageId: string) =>
      repos.runs.finish(runId, { status: "succeeded", lastMessageId });
    const clean = start("u1");
    const marked = start("u2");
    const read = start("u3");
    expect(clean.tainted).toBe(false);

    repos.runs.addTaintSources(marked.runId, [{ kind: "web", ref: "example.com" }]);
    repos.runs.appendToolCall(
      {
        runId: read.runId,
        tool: "web_search",
        ok: true,
        errorCode: null,
        durationMs: 1,
        hlWeight: 0,
        sourceUrls: null,
      },
      { isSearch: true, taintSources: [{ kind: "web", ref: "example.com" }] },
    );
    repos.runs.appendToolCall(
      {
        runId: read.runId,
        tool: "hl__get_account",
        ok: true,
        errorCode: null,
        durationMs: 1,
        hlWeight: 2,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [] },
    );
    repos.runs.addTaintSources(marked.runId, [{ kind: "web", ref: "example.com" }]);
    for (const [run, reply] of [
      [clean, "a1"],
      [marked, "a2"],
      [read, "a3"],
    ] as const) {
      finish(run.runId, reply);
    }

    expect([clean, marked, read].map((run) => repos.runs.get(run.runId)!.tainted)).toEqual([
      false,
      true,
      true,
    ]);
    expect([
      ...repos.runs.listTaintSourcesByOutputMessageIds(bot.botId, ["a1", "a2", "a3"]).keys(),
    ]).toEqual(expect.arrayContaining(["a2", "a3"]));
    // 只查给定窗口：窗口外的污染产出不算（SIGLA-2010）；带出写下它的 Run 的来源（ADR-0292 §1）
    expect(repos.runs.listTaintSourcesByOutputMessageIds(bot.botId, ["a1", "a3"])).toEqual(
      new Map([["a3", [{ kind: "web", ref: "example.com" }]]]),
    );
  });

  it("端点来源位（v32）：端点 Run 建行即为真；预设 Run 记干净、标记后只增不减；服务候选换成端点也记真；与污染位互不牵连", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const start = (provider: string, firstMessageId: string) =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider,
        modelId: "m",
        hits: null,
        firstMessageId,
      });
    const endpoint = start("custom", "u1");
    const preset = start("deepseek", "u2");
    const served = start("deepseek", "u3");
    expect(endpoint).toMatchObject({ customContext: true, tainted: false });
    expect(preset).toMatchObject({ customContext: false, tainted: false });

    repos.runs.markCustomContext(preset.runId);
    repos.runs.markCustomContext(preset.runId);
    repos.runs.setServedModel(served.runId, "custom", "fake-chat");
    expect(repos.runs.get(preset.runId)).toMatchObject({ customContext: true, tainted: false });
    expect(repos.runs.get(served.runId)).toMatchObject({
      provider: "custom",
      modelId: "fake-chat",
      modelOrigin: "custom",
      customContext: true,
    });
    // 换回预设候选：来源与端点位都不回落
    repos.runs.setServedModel(served.runId, "deepseek", "deepseek-flash");
    expect(repos.runs.get(served.runId)).toMatchObject({
      provider: "deepseek",
      modelOrigin: "custom",
      customContext: true,
    });
  });

  it("花费只收十进制字符串", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const run = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "openai",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });
    expect(() =>
      repos.runs.addUsage(run.runId, {
        inputTokens: 1,
        outputTokens: 1,
        cachedTokens: 0,
        costEstimateUsd: "1e-3",
        planAllowanceUsd: null,
      }),
    ).toThrow();
  });

  it("失败收尾带原因；已收尾的 Run 不被重放覆盖", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const run = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "openai",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });
    repos.runs.finish(run.runId, {
      status: "failed",
      failureReason: "rate_limited",
      lastMessageId: null,
    });
    repos.runs.finish(run.runId, { status: "succeeded", lastMessageId: null });
    expect(repos.runs.get(run.runId)).toMatchObject({
      status: "failed",
      failureReason: "rate_limited",
    });
  });

  it("user 来源不许带 hits", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    expect(() =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "anthropic",
        modelId: "m",
        hits,
        firstMessageId: null,
      }),
    ).toThrow(/only routine runs/);
  });

  it("tool 来源 URL 只收 http(s)，非法即整条明细不落库", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const run = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "anthropic",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });
    expect(() =>
      repos.runs.appendToolCall(
        {
          runId: run.runId,
          tool: "fetch_url",
          ok: true,
          errorCode: null,
          durationMs: 1,
          hlWeight: 0,
          sourceUrls: ["javascript:alert(1)"],
        },
        { isSearch: true, taintSources: [{ kind: "web", ref: "example.com" }] },
      ),
    ).toThrow();
    expect(repos.runs.get(run.runId)).toMatchObject({
      toolCallCount: 0,
      searchCount: 0,
      readUntrusted: false,
    });
  });

  it("routine 来源带 hits；user 来源带 routine_id 被 DDL 拒", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const routine = repos.routines.create({
      botId: bot.botId,
      name: "watch",
      task: "t",
      trigger: CONDITION,
      modelSlot: "check",
      enabled: true,
      nextFireAt: null,
    });
    const run = repos.runs.start({
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "anthropic",
      modelId: "m",
      hits,
      firstMessageId: null,
    });
    expect(repos.runs.get(run.runId)?.hits).toEqual(hits);
    expect(repos.runs.listByRoutine(routine.routineId, 20).map((r) => r.runId)).toEqual([
      run.runId,
    ]);

    expect(() =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        routineId: routine.routineId,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "anthropic",
        modelId: "m",
        hits: null,
        firstMessageId: null,
      }),
    ).toThrow(/CHECK constraint failed/);
  });

  it("按时间窗列出、保留期清理连同 tool 明细", () => {
    const { storage, repos, advance } = setup();
    const bot = seedBot(repos);
    const start = () =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "openai",
        modelId: "m",
        hits: null,
        firstMessageId: null,
      });
    const old = start();
    repos.runs.appendToolCall(
      {
        runId: old.runId,
        tool: "t",
        ok: true,
        errorCode: null,
        durationMs: 1,
        hlWeight: 0,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [] },
    );
    advance(86_400_000);
    const fresh = start();

    expect(
      repos.runs
        .listStartedBetween("2026-10-25T00:00:00.000Z", "2026-10-26T00:00:00.000Z")
        .map((r) => r.runId),
    ).toEqual([fresh.runId]);

    repos.runs.deleteStartedBefore("2026-10-25T00:00:00.000Z");
    expect(repos.runs.get(old.runId)).toBeNull();
    expect(repos.runs.get(fresh.runId)).not.toBeNull();
    expect(
      storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_run_tool_calls").one().n,
    ).toBe(0);
  });
});

describe("QuotaCounterRepository", () => {
  it("按日 × 种类原子加一；清理过期日", () => {
    const { repos } = setup();
    expect(repos.quota.get("2026-10-24", "search")).toBe(0);
    expect(repos.quota.increment("2026-10-24", "search")).toBe(1);
    expect(repos.quota.increment("2026-10-24", "search")).toBe(2);
    expect(repos.quota.increment("2026-10-24", "push")).toBe(1);
    expect(repos.quota.increment("2026-10-21", "push")).toBe(1);

    repos.quota.deleteBefore("2026-10-22");
    expect(repos.quota.get("2026-10-21", "push")).toBe(0);
    expect(repos.quota.get("2026-10-24", "search")).toBe(2);
  });

  it("incrementIfBelow：到上限即拒、不再计数；上限 0 恒拒（SIGLA-1659 检索配额）", () => {
    const { repos } = setup();
    expect(repos.quota.incrementIfBelow("2026-10-24", "search", 2)).toBe(true);
    expect(repos.quota.incrementIfBelow("2026-10-24", "search", 2)).toBe(true);
    expect(repos.quota.incrementIfBelow("2026-10-24", "search", 2)).toBe(false);
    expect(repos.quota.get("2026-10-24", "search")).toBe(2);
    // 次日重新计
    expect(repos.quota.incrementIfBelow("2026-10-25", "search", 2)).toBe(true);
    expect(repos.quota.incrementIfBelow("2026-10-26", "search", 0)).toBe(false);
    expect(repos.quota.get("2026-10-26", "search")).toBe(0);
  });
});

describe("WsTicketRepository", () => {
  it("只存哈希；一次性消费", async () => {
    const { storage, repos } = setup();
    const ticket = await repos.wsTickets.issue("bot-1");

    const stored = storage.sql
      .exec<{ ticket_hash: string }>("SELECT ticket_hash FROM bot_ws_tickets")
      .one();
    expect(stored.ticket_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.ticket_hash).not.toContain(ticket);

    expect(await repos.wsTickets.consume(ticket)).toBe("bot-1");
    expect(await repos.wsTickets.consume(ticket)).toBeNull();
  });

  it("过期即失效；TTL 超 60 s 拒绝签发；清理过期", async () => {
    const { repos, advance } = setup();
    await expect(repos.wsTickets.issue("bot-1", 60_001)).rejects.toThrow(RangeError);

    const ticket = await repos.wsTickets.issue("bot-1", 60_000);
    await repos.wsTickets.issue("bot-2", 1_000);
    advance(60_000);
    expect(await repos.wsTickets.consume(ticket)).toBeNull();

    repos.wsTickets.deleteExpired();
    expect(await repos.wsTickets.consume("anything")).toBeNull();
  });
});

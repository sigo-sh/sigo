import type { Trigger } from "@sigla/routines/server";

import { CONDITION, SCHEDULE, seedBot, setup } from "./__fixtures__/ownerDbHarness";
import { ProfileLimitError } from "./repositories/ProfileRepository";

describe("OwnerRepository", () => {
  it("ensure 建单行、重复调用原样返回；user_id 不符直接抛", () => {
    const { repos, advance } = setup();
    const owner = repos.owner.ensure({ userId: "u1", masterAddress: "0xabc" });
    expect(owner).toMatchObject({
      userId: "u1",
      status: "active",
      purgeAt: null,
      lastConnectedAt: null,
    });

    advance(1000);
    expect(repos.owner.ensure({ userId: "u1", masterAddress: "0xabc" })).toEqual(owner);
    expect(() => repos.owner.ensure({ userId: "u2", masterAddress: "0xdef" })).toThrow(
      /belongs to u1/,
    );
  });

  it("状态切换与连接时间", () => {
    const { repos, advance } = setup();
    repos.owner.ensure({ userId: "u1", masterAddress: "0xabc" });
    advance(60_000);
    repos.owner.setStatus("stopped", "2027-04-22T08:01:00.000Z");
    repos.owner.markConnected();
    expect(repos.owner.get()).toMatchObject({
      status: "stopped",
      statusChangedAt: "2026-10-24T08:01:00.000Z",
      purgeAt: "2027-04-22T08:01:00.000Z",
      lastConnectedAt: "2026-10-24T08:01:00.000Z",
    });
  });
});

describe("ModelCredentialRepository", () => {
  const sealedKey = {
    keyCiphertext: new Uint8Array([1, 2, 3]),
    keyNonce: new Uint8Array([4, 5]),
    dekWrapped: new Uint8Array([6]),
    kekVersion: 1,
  };

  it("只写密文：可回读面不含任何 key 字节，密文信封原样往返", () => {
    const { repos } = setup();
    const id = repos.modelCredential.add({
      provider: "anthropic",
      region: null,
      sealedKey,
      keyLast4: "abcd",
    });

    expect(repos.modelCredential.get(id)).toEqual({
      id,
      provider: "anthropic",
      region: null,
      endpoint: null,
      keyLast4: "abcd",
      kekVersion: 1,
      status: "ok",
      statusChangedAt: "2026-10-24T08:00:00.000Z",
      createdAt: "2026-10-24T08:00:00.000Z",
      updatedAt: "2026-10-24T08:00:00.000Z",
    });
    expect(repos.modelCredential.getSealedKey(id)).toEqual(sealedKey);
  });

  it("换 key 覆盖整把、把状态拉回 ok、录入时间随新 key 重置，列表顺序不变；删除只删这份", () => {
    const { repos, advance } = setup();
    const a = repos.modelCredential.add({
      provider: "openai",
      region: null,
      sealedKey,
      keyLast4: "1111",
    });
    const b = repos.modelCredential.add({
      provider: "deepseek",
      region: null,
      sealedKey,
      keyLast4: "3333",
    });
    repos.modelCredential.setStatus(a, "invalid_key");
    expect(repos.modelCredential.get(a)?.status).toBe("invalid_key");
    expect(repos.modelCredential.get(b)?.status).toBe("ok");

    advance(1000);
    repos.modelCredential.rotate(a, {
      region: null,
      sealedKey: { ...sealedKey, keyCiphertext: new Uint8Array([9]) },
      keyLast4: "2222",
    });
    expect(repos.modelCredential.get(a)).toMatchObject({
      keyLast4: "2222",
      status: "ok",
      createdAt: "2026-10-24T08:00:01.000Z",
      updatedAt: "2026-10-24T08:00:01.000Z",
    });
    expect(repos.modelCredential.list().map((item) => item.id)).toEqual([a, b]);

    repos.modelCredential.delete(a);
    expect(repos.modelCredential.get(a)).toBeNull();
    expect(repos.modelCredential.getSealedKey(a)).toBeNull();
    expect(repos.modelCredential.list().map((item) => item.id)).toEqual([b]);
  });

  it("provider 封闭：外键挡掉未知 provider；预设服务商至多一份，自定义端点可多份（部分唯一索引）", () => {
    const { repos } = setup();
    expect(() =>
      repos.modelCredential.add({
        provider: "mistral" as "openai",
        region: null,
        sealedKey,
        keyLast4: "x",
      }),
    ).toThrow(/FOREIGN KEY constraint failed/);

    repos.modelCredential.add({ provider: "openai", region: null, sealedKey, keyLast4: "1111" });
    expect(() =>
      repos.modelCredential.add({ provider: "openai", region: null, sealedKey, keyLast4: "2222" }),
    ).toThrow(/UNIQUE constraint failed/);

    const endpoint = (name: string) => ({
      name,
      baseUrl: `https://${name}.example.com/v1`,
      models: ["m1", "m2"],
    });
    const c1 = repos.modelCredential.add({
      provider: "custom",
      endpoint: endpoint("one"),
      sealedKey,
      keyLast4: "3333",
    });
    repos.modelCredential.add({
      provider: "custom",
      endpoint: endpoint("two"),
      sealedKey,
      keyLast4: "4444",
    });
    expect(repos.modelCredential.list()).toHaveLength(3);
    expect(repos.modelCredential.get(c1)).toMatchObject({
      provider: "custom",
      region: null,
      endpoint: endpoint("one"),
    });
  });

  it("模型槽：可跨凭证；没接模型 → null；外键挡住删除被引用的凭证", () => {
    const { repos } = setup();
    expect(repos.modelSlots.get()).toBeNull();
    const a = repos.modelCredential.add({
      provider: "openai",
      region: null,
      sealedKey,
      keyLast4: "1111",
    });
    const b = repos.modelCredential.add({
      provider: "deepseek",
      region: null,
      sealedKey,
      keyLast4: "2222",
    });
    const slots = {
      chat: { credentialId: a, modelId: "gpt-6-luna" },
      check: { credentialId: b, modelId: "deepseek-flash" },
    };
    repos.modelSlots.set(slots);
    expect(repos.modelSlots.get()).toEqual(slots);
    expect(repos.modelCredential.forSlot("check")?.id).toBe(b);
    expect(() => repos.modelCredential.delete(a)).toThrow(/FOREIGN KEY/);

    repos.modelSlots.clear();
    expect(repos.modelSlots.get()).toBeNull();
    expect(repos.modelCredential.forSlot("chat")).toBeNull();
    repos.modelCredential.delete(a);
    expect(repos.modelCredential.get(a)).toBeNull();
  });

  it("头像形状 / 颜色是封闭集合，由 DDL 兜底", () => {
    const { repos } = setup();
    const create = (avatar: unknown) =>
      repos.bots.create({
        name: "Scout",
        instructions: "",
        avatar: avatar as never,
        templateKey: null,
        templateVersion: null,
      });
    expect(() => create({ shape: "robot", color: "blue" })).toThrow(/CHECK constraint failed/);
    expect(() => create({ shape: "coin", color: "plum" })).toThrow(/CHECK constraint failed/);
  });
});

describe("ProfileRepository", () => {
  const USER = {
    source: "user",
    sourceBotId: null,
    sourceRunId: null,
    sourceMessageId: null,
  } as const;
  const fromBot = (botId: string) =>
    ({
      source: "bot_auto",
      sourceBotId: botId,
      sourceRunId: "run-1",
      sourceMessageId: "m-1",
    }) as const;

  it("≤ 280 字：281 字拒、空串拒（按码点）", () => {
    const { repos } = setup();
    expect(() => repos.profile.add("x".repeat(281), USER)).toThrow(ProfileLimitError);
    expect(() => repos.profile.add("", USER)).toThrow(ProfileLimitError);
    expect(repos.profile.add("x".repeat(280), USER).body).toHaveLength(280);
    // 按字（码点）计，与 DDL length() 同口径：280 个 emoji 合法。
    expect(() => repos.profile.add("🚀".repeat(280), USER)).not.toThrow();
  });

  it("按 updated_at 排序；改（版本 +1、归用户）、删；bot 删除后条目保留、来源置空", () => {
    const { repos, advance } = setup();
    const bot = seedBot(repos);
    const a = repos.profile.add("likes BTC", fromBot(bot.botId));
    advance(1000);
    const b = repos.profile.add("low risk", USER);
    advance(1000);
    const c = repos.profile.add("speaks zh", fromBot(bot.botId));
    advance(1000);
    expect(repos.profile.update(a.entryId, "likes BTC and ETH")).toMatchObject({
      body: "likes BTC and ETH",
      source: "user",
      sourceBotId: null,
      sourceRunId: null,
      revision: 2,
    });
    expect(repos.profile.listActive().map((e) => e.body)).toEqual([
      "low risk",
      "speaks zh",
      "likes BTC and ETH",
    ]);
    expect(repos.profile.update("missing", "x")).toBeNull();

    repos.bots.delete(bot.botId);
    expect(repos.profile.get(c.entryId)).toMatchObject({
      source: "bot_auto",
      sourceBotId: null,
      sourceRunId: null,
      sourceMessageId: null,
    });

    expect(repos.profile.remove(b.entryId)).toBe(true);
    expect(repos.profile.remove(b.entryId)).toBe(false);
    expect(repos.profile.listActive()).toHaveLength(2);
  });

  it("替换 / 失效 / 恢复都按版本：对不上不写", () => {
    const { repos } = setup();
    const old = repos.profile.add("5x", USER);
    expect(repos.profile.replace(old.entryId, 2, "3x", USER)).toBeNull();
    const next = repos.profile.replace(old.entryId, 1, "3x", USER)!;
    expect(repos.profile.get(old.entryId)).toMatchObject({ supersededBy: next.entryId });
    expect(repos.profile.update(old.entryId, "x")).toBeNull();
    expect(repos.profile.deactivate(next.entryId, 2)).toBe(false);
    expect(repos.profile.revertReplace(next.entryId, 1, old.entryId)).toBe(true);
    expect(repos.profile.listActive().map((e) => e.body)).toEqual(["5x"]);
    expect(repos.profile.restore(next.entryId, 2)).toBe(false);
    expect(repos.profile.restore(next.entryId, 1)).toBe(true);
  });
});

describe("BotRepository", () => {
  it("建、查、改；session 名由 bot_id 派生", () => {
    const { repos, advance } = setup();
    const bot = repos.bots.create({
      name: "Morning Brief",
      instructions: "brief me",
      avatar: { shape: "bell", color: "amber" },
      templateKey: "morning_brief",
      templateVersion: 1,
    });
    expect(bot).toMatchObject({
      botId: "id-001",
      sessionName: "bot-id-001",
      templateKey: "morning_brief",
    });
    expect(repos.bots.get(bot.botId)?.avatar).toEqual({ shape: "bell", color: "amber" });

    advance(1000);
    repos.bots.update(bot.botId, { instructions: "brief me shorter" });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      name: "Morning Brief",
      instructions: "brief me shorter",
      avatar: { shape: "bell", color: "amber" },
      updatedAt: "2026-10-24T08:00:01.000Z",
    });
    repos.bots.update(bot.botId, { avatar: { shape: "coins", color: "slate" } });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      instructions: "brief me shorter",
      avatar: { shape: "coins", color: "slate" },
    });
    expect(repos.bots.list()).toHaveLength(1);
  });

  it("线程摘要：消息落库刷新时间 / 预览，无文字保留上一条预览；已读游标与 assistant 消息比较", () => {
    const { repos, advance } = setup();
    const bot = repos.bots.create({
      name: "Scout",
      instructions: "",
      avatar: { shape: "bell", color: "amber" },
      templateKey: null,
      templateVersion: null,
    });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      lastMessageAt: null,
      lastMessagePreview: null,
      lastAssistantMessageAt: null,
      lastReadAt: null,
    });

    advance(1000);
    repos.bots.recordMessage(bot.botId, { role: "user", preview: "BTC 怎么看", seen: false });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      lastMessageAt: "2026-10-24T08:00:01.000Z",
      lastMessagePreview: "BTC 怎么看",
      lastAssistantMessageAt: null,
      // 线程摘要不算 bot 配置变更
      updatedAt: "2026-10-24T08:00:00.000Z",
    });

    advance(1000);
    repos.bots.recordMessage(bot.botId, { role: "assistant", preview: null, seen: false });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      lastMessageAt: "2026-10-24T08:00:02.000Z",
      lastMessagePreview: "BTC 怎么看",
      lastAssistantMessageAt: "2026-10-24T08:00:02.000Z",
      lastReadAt: null,
    });

    advance(1000);
    repos.bots.markRead(bot.botId);
    expect(repos.bots.get(bot.botId)?.lastReadAt).toBe("2026-10-24T08:00:03.000Z");

    // 正看着线程时到达的回复：已读游标同步推到这一条
    advance(1000);
    repos.bots.recordMessage(bot.botId, { role: "assistant", preview: "偏多", seen: true });
    expect(repos.bots.get(bot.botId)).toMatchObject({
      lastMessagePreview: "偏多",
      lastAssistantMessageAt: "2026-10-24T08:00:04.000Z",
      lastReadAt: "2026-10-24T08:00:04.000Z",
    });
  });

  it("名字长度 1~32 由 DDL 兜底", () => {
    const { repos } = setup();
    expect(() =>
      repos.bots.create({
        name: "x".repeat(33),
        instructions: "",
        avatar: { shape: "coin", color: "blue" },
        templateKey: null,
        templateVersion: null,
      }),
    ).toThrow(/CHECK constraint failed/);
  });

  it("删除 bot 级联硬删 Routine / 条件状态 / Run / tool 明细", () => {
    const { storage, repos } = setup();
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
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: true,
      baselinePending: true,
      snapshot: null,
    });
    const run = repos.runs.start({
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "anthropic",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });
    repos.runs.appendToolCall(
      {
        runId: run.runId,
        tool: "hl__get_account",
        ok: true,
        errorCode: null,
        durationMs: 10,
        hlWeight: 2,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [] },
    );

    // Routine 表归 routines 命名空间：删 bot 的联动由组合根调 `routines.removeBot`（同 connectors / skills 的 removeBot）
    repos.bots.delete(bot.botId);
    repos.routines.removeBot(bot.botId);

    for (const table of [
      "bot_bots",
      "routine_routines",
      "routine_condition_states",
      "bot_runs",
      "bot_run_tool_calls",
    ]) {
      expect(storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n).toBe(0);
    }
  });
});

describe("RoutineRepository", () => {
  it("trigger 过 zod 落库、读出原样还原", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const routine = repos.routines.create({
      botId: bot.botId,
      name: "brief",
      task: "do it",
      trigger: SCHEDULE,
      modelSlot: "chat",
      enabled: true,
      nextFireAt: "2026-10-25T07:00:00.000Z",
    });
    expect(repos.routines.get(routine.routineId)).toEqual(routine);
    expect(repos.routines.listByBot(bot.botId)).toEqual([routine]);
  });

  it("非法 trigger 不落库", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    expect(() =>
      repos.routines.create({
        botId: bot.botId,
        name: "bad",
        task: "",
        trigger: { ...CONDITION, intervalMin: 10 } as unknown as Trigger,
        modelSlot: "check",
        enabled: true,
        nextFireAt: null,
      }),
    ).toThrow();
    expect(repos.routines.list()).toEqual([]);
  });

  it("只改名字 / task ⇒ 条件状态不动（已成立的条件不重新武装）", () => {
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
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: null,
    });

    repos.routines.update(routine.routineId, {
      name: "renamed",
      task: "t2",
      trigger: CONDITION,
      modelSlot: "check",
      nextFireAt: null,
      desktopNodeId: null,
    });

    expect(repos.conditionStates.listByRoutine(routine.routineId)).toHaveLength(1);
    expect(repos.routines.get(routine.routineId)).toMatchObject({ name: "renamed", task: "t2" });
  });

  it("建条件 Routine ⇒ 每个条件一行：待命、首检定基线、没有快照", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const routine = repos.routines.create({
      botId: bot.botId,
      name: "watch",
      task: "t",
      trigger: {
        ...CONDITION,
        conditions: [
          ...CONDITION.conditions,
          { kind: "position_change", v: 1, target: { scope: "all" } },
        ],
      },
      modelSlot: "check",
      enabled: true,
      nextFireAt: null,
    });
    expect(
      repos.conditionStates
        .listByRoutine(routine.routineId)
        .map(({ idx, armed, baselinePending, snapshot }) => ({
          idx,
          armed,
          baselinePending,
          snapshot,
        })),
    ).toEqual([
      { idx: 0, armed: true, baselinePending: true, snapshot: null },
      { idx: 1, armed: true, baselinePending: true, snapshot: null },
    ]);
  });

  it("编辑 trigger ⇒ 条件状态整组重建（回到待命 + 首检定基线）", () => {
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
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: { v: 1, szi: "0.5" },
    });

    repos.routines.update(routine.routineId, {
      name: "watch",
      task: "t",
      trigger: { ...CONDITION, intervalMin: 15 },
      modelSlot: "check",
      nextFireAt: null,
      desktopNodeId: null,
    });

    const rebuilt = { idx: 0, armed: true, baselinePending: true, snapshot: null };
    expect(repos.conditionStates.listByRoutine(routine.routineId)).toMatchObject([rebuilt]);
    expect(repos.routines.get(routine.routineId)?.trigger).toMatchObject({ intervalMin: 15 });
  });

  it("开关、检查结果、推送时间；last_error 封闭集合", () => {
    const { storage, repos, advance } = setup();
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
    advance(1000);
    repos.routines.setEnabled(routine.routineId, false);
    repos.routines.recordCheck(routine.routineId, "rate_limited");
    repos.routines.markPushed(routine.routineId);
    repos.routines.setNextFireAt(routine.routineId, "2026-10-25T07:00:00.000Z");
    expect(repos.routines.get(routine.routineId)).toMatchObject({
      enabled: false,
      lastError: "rate_limited",
      checkFailures: 1,
      lastCheckedAt: "2026-10-24T08:00:01.000Z",
      lastPushedAt: "2026-10-24T08:00:01.000Z",
      nextFireAt: "2026-10-25T07:00:00.000Z",
    });

    repos.routines.recordCheck(routine.routineId, "upstream_error");
    expect(repos.routines.get(routine.routineId)).toMatchObject({
      lastError: "upstream_error",
      checkFailures: 2,
    });
    repos.routines.recordCheck(routine.routineId, null);
    expect(repos.routines.get(routine.routineId)).toMatchObject({
      lastError: null,
      checkFailures: 0,
    });

    expect(() =>
      storage.sql.exec(
        "UPDATE routine_routines SET last_error = 'model_error' WHERE routine_id = ?",
        routine.routineId,
      ),
    ).toThrow(/CHECK constraint failed/);
  });

  it("删 Routine：条件状态级联删，Run 保留且 routine_id 置空", () => {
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
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: true,
      baselinePending: true,
      snapshot: null,
    });
    const run = repos.runs.start({
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "check",
      modelAccess: "byok",
      provider: "anthropic",
      modelId: "m",
      hits: null,
      firstMessageId: null,
    });

    // Run 上的 routine_id 置空由宿主端口 `detachRoutine` 做（原外键 `ON DELETE SET NULL` 跨命名空间改应用层）
    repos.routines.delete(routine.routineId);
    repos.runs.detachRoutine(routine.routineId);

    expect(repos.conditionStates.listByRoutine(routine.routineId)).toEqual([]);
    expect(repos.runs.get(run.runId)?.routineId).toBeNull();
  });
});

describe("RunRepository · 入口（SIG-80）", () => {
  it("缺省记 app；Telegram 来文给 telegram，读回原样", () => {
    const { repos } = setup();
    const bot = seedBot(repos);
    const start = (entry?: "app" | "telegram") =>
      repos.runs.start({
        botId: bot.botId,
        source: "user",
        ...(entry === undefined ? {} : { entry }),
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "anthropic",
        modelId: "m",
        hits: null,
        firstMessageId: null,
      });
    expect(start().entry).toBe("app");
    const telegram = start("telegram");
    expect(repos.runs.get(telegram.runId)?.entry).toBe("telegram");
  });
});

describe("ConditionStateRepository", () => {
  it("upsert、读回、整体重置为基线", () => {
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
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: true,
      baselinePending: true,
      snapshot: null,
    });
    repos.conditionStates.save({
      routineId: routine.routineId,
      idx: 0,
      armed: false,
      baselinePending: false,
      snapshot: { v: 1, szi: "-1.25" },
    });
    expect(repos.conditionStates.listByRoutine(routine.routineId)).toEqual([
      {
        routineId: routine.routineId,
        idx: 0,
        armed: false,
        baselinePending: false,
        snapshot: { v: 1, szi: "-1.25" },
        updatedAt: "2026-10-24T08:00:00.000Z",
      },
    ]);

    repos.conditionStates.resetAllToBaseline();
    expect(repos.conditionStates.listByRoutine(routine.routineId)[0]).toMatchObject({
      armed: true,
      baselinePending: true,
    });

    expect(() =>
      repos.conditionStates.save({
        routineId: routine.routineId,
        idx: 1,
        armed: true,
        baselinePending: true,
        snapshot: { szi: "1" } as never,
      }),
    ).toThrow();
  });
});

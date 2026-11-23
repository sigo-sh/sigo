import { describe, expect, it } from "vitest";

import {
  ABOVE_SMA_20,
  ABOVE_SMA_50_CODE,
  backtestOf,
  backtestVersion,
  createObservation,
  OWNER,
  rpcHarness,
  save,
  trendDefinition,
  trendSource,
} from "./__fixtures__/libraryRpc";

// 观察点库（SIG-202）走主 seam：策略 RPC 契约 + 进程内替身（真校验、真编译、真引擎、样例行情）。只验外部行为：库条目、版本里
// 钉住的副本、回测结果；不看编译出的脚本文本。

describe("观察点库：Bot 新建 / 修改 / 列出，并在策略里引用", () => {
  it("新建是修订 1，策略引用时钉住副本；修改追加修订，列表标出落后的策略", async () => {
    const rpc = rpcHarness();
    const created = await createObservation(rpc, {
      ...ABOVE_SMA_20,
      bot: { botId: "bot-1", threadId: "thread-1" },
    });
    expect(created).toMatchObject({
      revision: 1,
      latestRevision: 1,
      name: "Above average",
      output: "boolean",
      inputs: [],
      reads: ["close"],
      usedBy: [],
      provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
    });

    const strategy = await save(rpc, {
      name: "Trend",
      definition: trendDefinition(created.id),
    });
    expect(strategy.version.definition?.observations[0]).toEqual({
      id: "trend",
      kind: "custom",
      libraryId: created.id,
      revision: 1,
    });
    expect(strategy.version.definition?.customObservations).toEqual([
      {
        libraryId: created.id,
        revision: 1,
        name: ABOVE_SMA_20.name,
        description: ABOVE_SMA_20.description,
        output: "boolean",
        inputs: [],
        code: ABOVE_SMA_20.code,
      },
    ]);
    const use = {
      scriptId: strategy.script.id,
      scriptName: "Trend",
      versionId: strategy.version.id,
      versionNumber: 1,
      revision: 1,
      latestVersion: true,
      deployments: [],
    };
    expect(await rpc.listCustomObservations({ ownerId: OWNER })).toEqual([
      expect.objectContaining({ id: created.id, revision: 1, usedBy: [{ ...use, behind: false }] }),
    ]);

    const modified = await rpc.saveCustomObservation({
      ownerId: OWNER,
      request: {
        ...ABOVE_SMA_20,
        observationId: created.id,
        baseRevision: 1,
        code: ABOVE_SMA_50_CODE,
      },
    });
    expect(modified).toMatchObject({
      ok: true,
      observation: { revision: 2, usedBy: [{ ...use, behind: true }] },
    });
    const [listed] = await rpc.listCustomObservations({ ownerId: OWNER });
    expect(listed).toMatchObject({ revision: 2, createdAt: created.createdAt });
    expect(listed).not.toHaveProperty("code");

    // 同样的内容再存一次不追加修订
    expect(
      await rpc.saveCustomObservation({
        ownerId: OWNER,
        request: {
          ...ABOVE_SMA_20,
          observationId: created.id,
          baseRevision: 2,
          code: ABOVE_SMA_50_CODE,
        },
      }),
    ).toMatchObject({ ok: true, observation: { revision: 2 } });

    expect(
      await rpc.getCustomObservation({
        ownerId: OWNER,
        request: { observationId: created.id, revision: 1 },
      }),
    ).toMatchObject({
      ok: true,
      observation: { revision: 1, latestRevision: 2, code: ABOVE_SMA_20.code },
    });
    expect(
      await rpc.getCustomObservation({
        ownerId: OWNER,
        request: { observationId: crypto.randomUUID() },
      }),
    ).toEqual({
      ok: false,
      error: "observation_not_found",
    });
    expect(
      await rpc.saveCustomObservation({
        ownerId: OWNER,
        request: {
          ...ABOVE_SMA_20,
          observationId: crypto.randomUUID(),
          baseRevision: 1,
        },
      }),
    ).toEqual({ ok: false, error: "observation_not_found" });
  });

  it("修改要带读到的修订号：库里已有更新的修订就拒绝，不追加修订", async () => {
    const rpc = rpcHarness();
    const created = await createObservation(rpc, ABOVE_SMA_20);
    const edit = { ...ABOVE_SMA_20, observationId: created.id, code: ABOVE_SMA_50_CODE };
    expect(await rpc.saveCustomObservation({ ownerId: OWNER, request: edit })).toMatchObject({
      ok: false,
      error: "invalid_request",
      message: expect.stringContaining("baseRevision"),
    });
    expect(
      await rpc.saveCustomObservation({ ownerId: OWNER, request: { ...edit, baseRevision: 1 } }),
    ).toMatchObject({
      ok: true,
      observation: { revision: 2 },
    });
    // 另一个对话也基于修订 1 改：拒绝，并告知最新修订
    expect(
      await rpc.saveCustomObservation({
        ownerId: OWNER,
        request: {
          ...edit,
          baseRevision: 1,
          code: "const average = ta.sma(close, 100);\nreturn close.at(0) > average;",
        },
      }),
    ).toEqual({ ok: false, error: "revision_conflict", latestRevision: 2 });
    const [listed] = await rpc.listCustomObservations({ ownerId: OWNER });
    expect(listed?.revision).toBe(2);
  });

  it("请求里夹带的副本被库里的替换：副本只能来自库", async () => {
    const rpc = rpcHarness();
    const created = await createObservation(rpc, ABOVE_SMA_20);
    const forged = {
      ...trendDefinition(created.id, 1),
      customObservations: [
        {
          libraryId: created.id,
          revision: 1,
          ...ABOVE_SMA_20,
          inputs: [],
          code: "return true;",
        },
      ],
    };
    const saved = await save(rpc, { name: "Forged", definition: forged });
    expect(saved.version.definition?.customObservations?.[0]?.code).toBe(ABOVE_SMA_20.code);
  });
});

describe("库里改了不影响已有版本；「更新到新版」产生新版本", () => {
  it("改库之后旧版本的回测仍按钉住的副本；更新后的新版本按新代码", async () => {
    const rpc = rpcHarness();
    const created = await createObservation(rpc, ABOVE_SMA_20);
    const v1 = await save(rpc, { name: "Trend", definition: trendDefinition(created.id) });

    await createObservation(rpc, {
      ...ABOVE_SMA_20,
      observationId: created.id,
      baseRevision: 1,
      code: ABOVE_SMA_50_CODE,
    });

    // v1 第一次回测发生在改库之后：仍与 20 根均线的手写脚本一致
    const { reused, ...afterEdit } = await backtestVersion(rpc, v1.version.id);
    expect(reused).toBe(false);
    const sma20 = await backtestOf(rpc, { name: "SMA 20", source: trendSource(20) });
    const sma50 = await backtestOf(rpc, { name: "SMA 50", source: trendSource(50) });
    expect(JSON.stringify(afterEdit)).toBe(sma20);
    expect(sma50).not.toBe(sma20);
    const detail = await rpc.getStrategy({
      ownerId: OWNER,
      request: {
        scriptId: v1.script.id,
        versionId: v1.version.id,
      },
    });
    if (!detail.ok) throw new Error(detail.error);
    expect(detail.overview.version?.definition?.customObservations?.[0]).toMatchObject({
      revision: 1,
      code: ABOVE_SMA_20.code,
    });

    const updated = await rpc.updateStrategyObservations({
      ownerId: OWNER,
      request: {
        scriptId: v1.script.id,
        bot: { botId: "bot-1" },
      },
    });
    if (!updated.ok) throw new Error(JSON.stringify(updated));
    expect(updated.version.number).toBe(2);
    expect(updated.version.provenance).toEqual({ kind: "bot", botId: "bot-1", threadId: null });
    expect(updated.updates).toEqual([
      { observationId: created.id, name: "Above average", fromRevision: 1, toRevision: 2 },
    ]);
    const { reused: _reused, ...v2Result } = await backtestVersion(rpc, updated.version.id);
    expect(JSON.stringify(v2Result)).toBe(sma50);

    expect(
      await rpc.updateStrategyObservations({ ownerId: OWNER, request: { scriptId: v1.script.id } }),
    ).toEqual({
      ok: false,
      error: "up_to_date",
    });
    const [listed] = await rpc.listCustomObservations({ ownerId: OWNER });
    expect(listed?.usedBy).toEqual([
      expect.objectContaining({ versionNumber: 2, revision: 2, behind: false }),
    ]);
  });

  it("新修订改了输出类型：更新到新版回全部问题，不存新版本", async () => {
    const rpc = rpcHarness();
    const created = await createObservation(rpc, ABOVE_SMA_20);
    const v1 = await save(rpc, { name: "Trend", definition: trendDefinition(created.id) });
    await createObservation(rpc, {
      ...ABOVE_SMA_20,
      observationId: created.id,
      baseRevision: 1,
      output: "number",
      code: "return close.at(0) - ta.sma(close, 20);",
    });

    const updated = await rpc.updateStrategyObservations({
      ownerId: OWNER,
      request: { scriptId: v1.script.id },
    });
    expect(updated).toMatchObject({
      ok: false,
      error: "invalid_definition",
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "invalid_observation_type", ruleId: "exit" }),
        expect.objectContaining({ code: "invalid_observation_type", ruleId: "enter" }),
      ]),
    });
    const detail = await rpc.getStrategy({ ownerId: OWNER, request: { scriptId: v1.script.id } });
    if (!detail.ok) throw new Error(detail.error);
    expect(detail.overview.versions).toHaveLength(1);
  });

  it("显式写旧修订号就钉旧的；只更新选中的观察点", async () => {
    const rpc = rpcHarness();
    const first = await createObservation(rpc, ABOVE_SMA_20);
    const second = await createObservation(rpc, { ...ABOVE_SMA_20, name: "Second" });
    for (const id of [first.id, second.id]) {
      await createObservation(rpc, {
        ...ABOVE_SMA_20,
        observationId: id,
        baseRevision: 1,
        code: ABOVE_SMA_50_CODE,
      });
    }
    const definition = trendDefinition(first.id, 1);
    const both = {
      ...definition,
      observations: [
        ...definition.observations,
        { id: "other", kind: "custom", libraryId: second.id, revision: 1 },
      ],
    };
    const v1 = await save(rpc, { name: "Pinned", definition: both });
    expect(v1.version.definition?.customObservations?.map(({ revision }) => revision)).toEqual([
      1, 1,
    ]);

    const updated = await rpc.updateStrategyObservations({
      ownerId: OWNER,
      request: {
        scriptId: v1.script.id,
        observationIds: [second.id],
      },
    });
    if (!updated.ok) throw new Error(JSON.stringify(updated));
    expect(updated.updates).toEqual([expect.objectContaining({ observationId: second.id })]);
    expect(
      updated.version.definition?.observations.map((node) =>
        node.kind === "custom" ? [node.libraryId, node.revision] : null,
      ),
    ).toEqual([
      [first.id, 1],
      [second.id, 2],
    ]);
  });
});

import { describe, expect, it } from "vitest";

import { OFFICIAL_TEMPLATES } from "../domain/templates/officialTemplates";
import { DSL_VERSION } from "../domain/value-objects/versions";
import { createNodeSqliteStorage } from "../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { migrateStrategySchema } from "../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import { createSqliteStrategyRepository } from "../infrastructure/sqlite/strategyRepository";
import { liveStartSetup } from "./__fixtures__/liveDeploymentHarness";
import { botStrategies, saveScriptVersion, strategyList } from "./authoring";
import { deploymentEvents, deploymentView, listDeployments } from "./deployments";
import { quotaUsage } from "./quota";
import { CreateScriptRequestSchema, RenameScriptRequestSchema } from "./requests";
import { createScript, saveVersion, scriptDetail, type VersionSaveDeps } from "./strategyScripts";

// 保存策略版本（SIGLA-1870）：官方模板和用户源码走同一条路——静态校验、转译、静态取参数；源码与产物一起存。

function createHarness() {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  const deps: VersionSaveDeps = {
    archive: { market: () => Promise.resolve(null) },
    repository: createSqliteStrategyRepository(storage.sql),
    now: () => 1_000,
    newId: () => crypto.randomUUID(),
  };
  const script = createScript(deps, { name: "Ideas", description: "" });
  return { deps, storage, scriptId: script.id };
}

it("改名沿用创建的名称规则，保留脚本的其他字段", () => {
  const { deps, scriptId } = createHarness();
  const original = deps.repository.getScript(scriptId);
  for (const name of ["  ", "x".repeat(81)]) {
    expect(CreateScriptRequestSchema.safeParse({ name }).success).toBe(false);
    expect(RenameScriptRequestSchema.safeParse({ name }).success).toBe(false);
  }
  const { name } = RenameScriptRequestSchema.parse({ name: ` ${"x".repeat(80)} ` });
  expect(name).toBe("x".repeat(80));
  expect(deps.repository.renameScript(scriptId, name)).toEqual({ ...original, name });
  expect(deps.repository.getScript(scriptId)).toEqual({ ...original, name });
});

it("启动和删除按队列顺序执行，运行中与暂停中的实盘部署均阻止删除", async () => {
  const h = liveStartSetup();
  h.backtest();
  const starting = h.runner.startLive(h.request, "mobile");
  const deleting = h.runner.deleteScript(h.scriptId);
  const started = await starting;
  if (!started.ok) throw new Error(started.error);
  const id = started.deployment.id;
  const blocked = { ok: false, error: "strategy_has_active_deployments" };
  expect(await deleting).toEqual(blocked);
  expect(await h.runner.pause(id)).toMatchObject({ ok: true, deployment: { status: "paused" } });
  expect(await h.runner.deleteScript(h.scriptId)).toEqual(blocked);
  expect(scriptDetail(h.deps, h.scriptId)?.script.id).toBe(h.scriptId);
  expect(quotaUsage(h.deps)).toMatchObject({ backtests: { used: 1 }, deployments: { active: 1 } });

  expect(await h.runner.stop(id, "keep")).toMatchObject({ ok: true });
  expect(await h.runner.deleteScript(h.scriptId)).toEqual({ ok: true });
  expect(await h.runner.startLive(h.request, "mobile")).toEqual({
    ok: false,
    error: "script_not_found",
  });
  expect(quotaUsage(h.deps)).toMatchObject({ backtests: { used: 1 }, deployments: { active: 0 } });
  expect(deploymentView(h.deps, id)).toMatchObject({
    deployment: { status: "stopped" },
    scriptName: "counting",
    versionNumber: 1,
  });
  expect(deploymentEvents(h.deps, id, { limit: 20 })?.items.length).toBeGreaterThan(0);
  expect(listDeployments(h.deps, { status: "stopped", limit: 20 }).items).toMatchObject([
    { scriptName: "counting", deployment: { id } },
  ]);
});

it("软删从全量策略、Bot 筛选与汇总移除，并拦住等待行情的版本写入", async () => {
  const h = liveStartSetup();
  const botId = "bot-1";
  const create = (name: string) =>
    saveScriptVersion(
      h.deps,
      { name, description: "", source: "state.n = 1;", bot: { botId } },
      (write) => h.storage.transactionSync(write),
    );
  const removed = await create("Removed");
  const kept = await create("Kept");
  if (!removed.ok || !kept.ok) throw new Error("expected strategies");
  const { id } = removed.script;
  expect(botStrategies(h.deps, botId)).toHaveLength(2);
  const saving = saveVersion(h.deps, id, { source: "state.n = 2;" });
  expect(await h.runner.deleteScript(id)).toEqual({ ok: true });
  expect(await saving).toEqual({ ok: false, error: "script_not_found" });
  expect(h.deps.repository.listVersions(id)).toHaveLength(1);
  expect(new Set(strategyList(h.deps).scripts.map(({ script }) => script.id))).toEqual(
    new Set([h.scriptId, kept.script.id]),
  );
  expect(strategyList(h.deps, { botId })).toMatchObject({
    scripts: [{ script: { id: kept.script.id } }],
    summary: { activeDeployments: 0, pausedDeployments: 0 },
  });
  expect(botStrategies(h.deps, botId).map(({ script }) => script.id)).toEqual([kept.script.id]);
  expect(scriptDetail(h.deps, id)).toBeNull();
});

describe("saveVersion", () => {
  it("用户源码：存源码和产物，来源记 user，参数静态取出", async () => {
    const { deps, scriptId } = createHarness();
    const source = 'const fast = input.int("Fast", 12);\nconst ema = ta.ema(close, fast);';
    const saved = await saveVersion(deps, scriptId, { source });
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.version).toMatchObject({
      number: 1,
      dslVersion: DSL_VERSION,
      source,
      origin: { kind: "user" },
      params: [{ kind: "int", title: "Fast", defval: 12 }],
    });
    expect(saved.version.compiled).toContain("const ema = ta.ema(close, fast);");
    expect(deps.repository.getVersion(saved.version.id)).toEqual(saved.version);
  });

  it("官方模板：走同一条校验转译，来源记模板 id", async () => {
    const { deps, scriptId } = createHarness();
    const saved = await saveVersion(deps, scriptId, { templateId: "rsi-reversion" });
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.version.origin).toEqual({
      kind: "official_template",
      templateId: "rsi-reversion",
    });
    expect(saved.version.params.map((param) => param.title)).toEqual([
      "RSI length",
      "Oversold level",
      "Exit level",
    ]);
  });

  it("每个官方模板都能通过静态校验", async () => {
    const { deps, scriptId } = createHarness();
    for (const template of OFFICIAL_TEMPLATES) {
      expect((await saveVersion(deps, scriptId, { templateId: template.id })).ok).toBe(true);
    }
  });

  it("校验不过：不存版本，返回全部问题与行列号", async () => {
    const { deps, scriptId } = createHarness();
    const saved = await saveVersion(deps, scriptId, {
      source: "const t = Date.now();\nfetch(String(t));",
    });
    expect(saved).toEqual({
      ok: false,
      error: "invalid_script",
      issues: [
        expect.objectContaining({ line: 1, column: 11 }),
        expect.objectContaining({ line: 2, column: 1 }),
      ],
    });
    expect(deps.repository.listVersions(scriptId)).toEqual([]);
  });

  it("SIGLA-1870 之前存下的模板版本（没有产物列）：读的时候按源码现转译", () => {
    const { deps, storage, scriptId } = createHarness();
    const template = OFFICIAL_TEMPLATES.find((item) => item.id === "rsi-reversion");
    if (template?.kind !== "code") throw new Error("missing legacy RSI template");
    storage.sql.exec(
      `INSERT INTO versions (id, script_id, number, created_at, dsl_version, source, template_id, params_json)
       VALUES ('legacy', ?, 1, 0, 1, ?, ?, '[]')`,
      scriptId,
      template.source,
      template.id,
    );
    const legacy = deps.repository.getVersion("legacy");
    expect(legacy?.origin).toEqual({ kind: "official_template", templateId: template.id });
    expect(legacy?.compiled).toContain("ta.rsi(close, length)");
    expect(deps.repository.getExecutableVersions(["legacy"])).toEqual([
      { id: "legacy", compiled: legacy?.compiled },
    ]);
  });
});

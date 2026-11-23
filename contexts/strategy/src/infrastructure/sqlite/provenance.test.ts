import { expect, it } from "vitest";

import { createDeploymentHarness } from "../../application/__fixtures__/deploymentHarness";
import type { Provenance } from "../../domain/entities/strategy";
import { createNodeSqliteStorage } from "./__fixtures__/nodeSqliteStorage";
import { createSqliteDeploymentRepository } from "./deploymentRepository";
import { migrateStrategySchema } from "./migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "./migrations";
import { createSqliteStrategyRepository } from "./strategyRepository";

// 出处（SIGLA-2187，迁移 v7）：版本与部署往返持久化；v6 的旧行迁移后出处为 null（不回填）；部署 save 时原样写回。

const BOT: Provenance = { kind: "bot", botId: "bot-1", threadId: "thread-9" };

it("v6 的旧版本 / 旧部署迁移后出处为 null；新写的 Bot / 用户 / 不明三种出处往返不变", async () => {
  const h = createDeploymentHarness();
  const paper = await h.start();
  const version = h.deps.repository.getVersion(paper.versionId)!;
  const snapshot = h.deps.deployments.snapshot(paper.id)!;

  const old = createNodeSqliteStorage();
  migrateStrategySchema(old, STRATEGY_SCHEMA_MIGRATIONS.slice(0, 6), () => new Date(0));
  const strategies = createSqliteStrategyRepository(old.sql);
  old.sql.exec(
    "INSERT INTO scripts (id, name, description, created_at) VALUES (?, 'old', '', 0)",
    paper.scriptId,
  );
  old.sql.exec(
    `INSERT INTO versions (id, script_id, number, created_at, dsl_version, source, template_id, params_json, compiled, origin_kind)
    VALUES (?, ?, 1, 0, ?, ?, '', '[]', ?, 'user')`,
    version.id,
    paper.scriptId,
    version.dslVersion,
    version.source,
    version.compiled,
  );
  strategies.createRunConfig(h.deps.repository.getRunConfig(paper.runConfigId)!);
  old.sql.exec(
    `INSERT INTO deployments (id, script_id, version_id, run_config_id, config_json, status, started_at, cursor, last_close, snapshot_json)
    VALUES (?, ?, ?, ?, ?, 'running', 0, 0, '1', ?)`,
    paper.id,
    paper.scriptId,
    paper.versionId,
    paper.runConfigId,
    JSON.stringify(paper.config),
    JSON.stringify(snapshot),
  );
  expect(migrateStrategySchema(old, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0))).toEqual([
    7, 8, 9, 10, 11,
  ]);
  const deployments = createSqliteDeploymentRepository(old);
  expect(strategies.getVersion(version.id)?.provenance).toBeNull();
  expect(strategies.getVersion(version.id)).not.toHaveProperty("definition");
  expect(strategies.listVersions(paper.scriptId)[0]?.provenance).toBeNull();
  expect(deployments.get(paper.id)?.provenance).toBeNull();

  for (const provenance of [BOT, { kind: "user" } as const, null]) {
    const saved = strategies.appendVersion({ ...version, id: crypto.randomUUID(), provenance });
    expect(strategies.getVersion(saved.id)?.provenance).toEqual(provenance);
    const deployment = { ...paper, id: crypto.randomUUID(), provenance };
    deployments.insert(deployment, snapshot);
    expect(deployments.get(deployment.id)).toEqual(deployment);
    deployments.save({ ...deployment, muted: true }, { snapshot, events: [], equity: null });
    expect(deployments.get(deployment.id)?.provenance).toEqual(provenance);
  }
});

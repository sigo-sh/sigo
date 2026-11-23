import { expect, it } from "vitest";

import { createDeploymentHarness } from "../../application/__fixtures__/deploymentHarness";
import { createNodeSqliteStorage } from "./__fixtures__/nodeSqliteStorage";
import { createSqliteDeploymentRepository } from "./deploymentRepository";
import { migrateStrategySchema } from "./migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "./migrations";
import { createSqliteStrategyRepository } from "./strategyRepository";

it("v5 旧部署迁移后全部为 paper；两种 mode 往返持久化且不可更新", async () => {
  const h = createDeploymentHarness();
  const paper = await h.start();
  const old = createNodeSqliteStorage();
  migrateStrategySchema(old, STRATEGY_SCHEMA_MIGRATIONS.slice(0, 5), () => new Date(0));
  const repo = createSqliteStrategyRepository(old.sql);
  repo.createScript(h.deps.repository.getScript(paper.scriptId)!);
  // 旧库还没有出处列（v7）：按 v3 的列写版本行
  const version = h.deps.repository.getVersion(paper.versionId)!;
  old.sql.exec(
    `INSERT INTO versions (id, script_id, number, created_at, dsl_version, source, template_id, params_json, compiled, origin_kind)
    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, 'user')`,
    version.id,
    version.scriptId,
    version.number,
    version.createdAt,
    version.dslVersion,
    version.source,
    JSON.stringify(version.params),
    version.compiled,
  );
  repo.createRunConfig(h.deps.repository.getRunConfig(paper.runConfigId)!);
  const snapshot = h.deps.deployments.snapshot(paper.id)!;
  old.sql.exec(
    `INSERT INTO deployments (id, script_id, version_id, run_config_id, config_json, status, started_at, cursor, last_close, snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    paper.id,
    paper.scriptId,
    paper.versionId,
    paper.runConfigId,
    JSON.stringify(paper.config),
    paper.status,
    paper.startedAt,
    paper.cursor,
    paper.lastClose,
    JSON.stringify(snapshot),
  );
  expect(migrateStrategySchema(old, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0))).toEqual([
    6, 7, 8, 9, 10, 11,
  ]);
  const deployments = createSqliteDeploymentRepository(old);
  expect(deployments.get(paper.id)).toMatchObject({ mode: "paper", provenance: null });
  for (const mode of ["paper", "live"] as const) {
    const deployment = { ...paper, mode, id: crypto.randomUUID() };
    deployments.insert(deployment, snapshot);
    expect(createSqliteDeploymentRepository(old).get(deployment.id)).toEqual(deployment);
    expect(() =>
      deployments.save(
        { ...deployment, mode: mode === "paper" ? "live" : "paper" },
        { snapshot, events: [], equity: null },
      ),
    ).toThrow("mode is immutable");
    expect(deployments.get(deployment.id)?.mode).toBe(mode);
  }
});

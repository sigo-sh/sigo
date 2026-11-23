import { describe, expect, it } from "vitest";

import { migrateNamespaces } from "@sigla/do-sqlite";
import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { MODEL_ACCESS_MIGRATIONS } from "./migrationSets";

const NOW = () => new Date("2026-11-19T00:00:00.000Z");

// model-access 命名空间 v1（SIG-141）：由 bot 的 `bot_model_*` 四张表迁来，表名前缀 `model_`；这里守形状：前缀纪律、对象数、种子行、版本账。
describe("model-access 的 schema（model_access 命名空间）", () => {
  it("空库跑到最新：v1，表 / 索引全部 model_ 前缀", () => {
    const storage = createNodeSqliteOwnerStorage();

    expect(migrateNamespaces(storage, [MODEL_ACCESS_MIGRATIONS], NOW)).toEqual([
      { namespace: "model_access", from: 0, to: 1, applied: [1] },
    ]);
    const objects = storage.sql
      .exec<{
        type: string;
        name: string;
      }>(
        "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
      )
      .toArray();
    expect(objects.filter((object) => !object.name.startsWith("model_"))).toEqual([]);
    expect(objects.map((object) => `${object.type}:${object.name}`)).toEqual([
      "table:model_access",
      "table:model_credentials",
      "index:model_credentials_one_per_preset",
      "table:model_providers",
      "table:model_slots",
    ]);
  });

  it("种子行：模型 provider 参照表", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [MODEL_ACCESS_MIGRATIONS], NOW);

    expect(
      storage.sql
        .exec<{ provider: string }>("SELECT provider FROM model_providers ORDER BY rowid")
        .toArray()
        .map((row) => row.provider),
    ).toEqual([
      "anthropic",
      "openai",
      "deepseek",
      "openrouter",
      "kimi",
      "glm",
      "custom",
      "opencode_go",
    ]);
  });

  it("再迁幂等：不重跑", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [MODEL_ACCESS_MIGRATIONS], NOW);
    expect(migrateNamespaces(storage, [MODEL_ACCESS_MIGRATIONS], NOW)).toEqual([
      { namespace: "model_access", from: 1, to: 1, applied: [] },
    ]);
  });
});

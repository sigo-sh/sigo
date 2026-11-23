import { CONNECTORS_MIGRATIONS, createConnectorsRepositories } from "@sigla/connectors/server";
import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";
import {
  createExecutionTargetRepositories,
  EXECUTION_TARGET_MIGRATIONS,
} from "@sigla/execution-target/server";
import { createModelAccessRepositories, MODEL_ACCESS_MIGRATIONS } from "@sigla/model-access/server";
import { createRoutinesRepositories, ROUTINES_MIGRATIONS } from "@sigla/routines/server";
import { createSkillsRepositories, SKILLS_MIGRATIONS } from "@sigla/skills/server";

import { createCoreRepositories, type CoreRepositoryOptions } from "../coreRepositories";
import { uuidv7 } from "../ids";
import { BOT_MIGRATIONS, OWNER_OUTBOX_MIGRATIONS } from "../migrationSets";

// 核心单测的所有者库替身：同组合根（`apps/bot` 的 `OwnerStores`）一样把核心与能力 context 的迁移集与 repository 合在一份存储上，
// 让核心用例的测试照真实 schema 摆数据（能力 context 的表经各自的 repository 写）。只给测试用，生产组合在 `apps/bot`。

/** 迁移全部命名空间并装配核心 + 能力 context 的 repository。 */
export function openTestOwnerDatabase(storage: OwnerStorage, options: CoreRepositoryOptions = {}) {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => uuidv7(now()));
  migrateNamespaces(
    storage,
    [
      OWNER_OUTBOX_MIGRATIONS,
      BOT_MIGRATIONS,
      EXECUTION_TARGET_MIGRATIONS,
      MODEL_ACCESS_MIGRATIONS,
      SKILLS_MIGRATIONS,
      CONNECTORS_MIGRATIONS,
      ROUTINES_MIGRATIONS,
    ],
    now,
  );
  const core = createCoreRepositories(storage, { now, newId });
  const routines = createRoutinesRepositories(storage, { now, newId });
  return {
    ...core,
    ...createModelAccessRepositories(storage, { now, newId }),
    ...createConnectorsRepositories(storage, { now, newId }),
    ...createSkillsRepositories(storage, {
      host: {
        botsExist: (botIds) => core.bots.allExist(botIds),
        recordAudit: (stage, detail, at) => core.audit.appendOwnerEventAt(stage, detail, at),
        recentlyLoadedSkills: (botId) => core.runs.recentlyLoadedSkills(botId),
        conversationAlive: (botId, threadId) => core.bots.conversationAlive(botId, threadId),
      },
      now,
      newId,
    }),
    ...routines,
    ...createExecutionTargetRepositories(storage, { now, newId }),
  };
}

import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import { ROUTINES_MIGRATIONS } from "./migrationSets";
import { ConditionStateRepository } from "./repositories/ConditionStateRepository";
import type { RepositoryContext } from "./repositories/context";
import { RoutineRepository } from "./repositories/RoutineRepository";
import { WebhookRepository } from "./repositories/WebhookRepository";

/** routines 自有表的 repository（`routine_` 前缀，ADR-0327 §4）。所有者 DO 的组合根把它并进自己的库。 */
export interface RoutinesRepositories {
  readonly routines: RoutineRepository;
  readonly conditionStates: ConditionStateRepository;
  /** Routine 入站 webhook 的令牌与来件记录（SIGLA-2439）。 */
  readonly webhooks: WebhookRepository;
}

export interface RoutinesDatabaseOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移（含 {@link ROUTINES_MIGRATIONS}）的存储上装配 repository。 */
export function createRoutinesRepositories(
  storage: OwnerStorage,
  options: RoutinesDatabaseOptions = {},
): RoutinesRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    routines: new RoutineRepository(ctx),
    conditionStates: new ConditionStateRepository(ctx),
    webhooks: new WebhookRepository(ctx),
  };
}

/** 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。 */
export function openRoutinesDatabase(
  storage: OwnerStorage,
  options: RoutinesDatabaseOptions = {},
): RoutinesRepositories {
  migrateNamespaces(storage, [ROUTINES_MIGRATIONS], options.now ?? (() => new Date()));
  return createRoutinesRepositories(storage, options);
}

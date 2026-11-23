import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import { MODEL_ACCESS_MIGRATIONS } from "./migrationSets";
import type { RepositoryContext } from "./repositories/context";
import { ModelAccessRepository } from "./repositories/ModelAccessRepository";
import { ModelCredentialRepository } from "./repositories/ModelCredentialRepository";
import { ModelSlotRepository } from "./repositories/ModelSlotRepository";

/** model-access 自有表的 repository（`model_` 前缀，ADR-0327 §4）。所有者 DO 的组合根把它并进自己的库。 */
export interface ModelAccessRepositories {
  readonly modelCredential: ModelCredentialRepository;
  readonly modelSlots: ModelSlotRepository;
  readonly modelAccess: ModelAccessRepository;
}

export interface ModelAccessDatabaseOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移（含 {@link MODEL_ACCESS_MIGRATIONS}）的存储上装配 repository。 */
export function createModelAccessRepositories(
  storage: OwnerStorage,
  options: ModelAccessDatabaseOptions = {},
): ModelAccessRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    modelCredential: new ModelCredentialRepository(ctx),
    modelSlots: new ModelSlotRepository(ctx),
    modelAccess: new ModelAccessRepository(ctx),
  };
}

/** 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。 */
export function openModelAccessDatabase(
  storage: OwnerStorage,
  options: ModelAccessDatabaseOptions = {},
): ModelAccessRepositories {
  migrateNamespaces(storage, [MODEL_ACCESS_MIGRATIONS], options.now ?? (() => new Date()));
  return createModelAccessRepositories(storage, options);
}

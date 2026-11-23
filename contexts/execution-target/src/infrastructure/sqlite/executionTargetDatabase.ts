import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import { EXECUTION_TARGET_MIGRATIONS } from "./migrationSets";
import { ComputerSettlementRepository } from "./repositories/allowance/ComputerSettlementRepository";
import { ComputerArtifactRepository } from "./repositories/ComputerArtifactRepository";
import type { RepositoryContext } from "./repositories/context";
import { DesktopActionRepository } from "./repositories/desktop/DesktopActionRepository";
import { DesktopApproverRepository } from "./repositories/desktop/DesktopApproverRepository";
import { DesktopCommandRepository } from "./repositories/desktop/DesktopCommandRepository";
import { DesktopNodeRepository } from "./repositories/desktop/DesktopNodeRepository";

/** execution-target 自有表的 repository（`xt_` 前缀，ADR-0327 §4）。所有者 DO 的组合根把它并进自己的库。 */
export interface ExecutionTargetRepositories {
  readonly computerSettlements: ComputerSettlementRepository;
  readonly computerArtifacts: ComputerArtifactRepository;
  readonly desktopNodes: DesktopNodeRepository;
  readonly desktopActions: DesktopActionRepository;
  readonly desktopApprovers: DesktopApproverRepository;
  readonly desktopCommands: DesktopCommandRepository;
}

export interface ExecutionTargetDatabaseOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移（含 {@link EXECUTION_TARGET_MIGRATIONS}）的存储上装配 repository。 */
export function createExecutionTargetRepositories(
  storage: OwnerStorage,
  options: ExecutionTargetDatabaseOptions = {},
): ExecutionTargetRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    computerSettlements: new ComputerSettlementRepository(ctx),
    computerArtifacts: new ComputerArtifactRepository(ctx),
    desktopNodes: new DesktopNodeRepository(ctx),
    desktopActions: new DesktopActionRepository(ctx),
    desktopApprovers: new DesktopApproverRepository(ctx),
    desktopCommands: new DesktopCommandRepository(ctx),
  };
}

/**
 * 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。
 */
export function openExecutionTargetDatabase(
  storage: OwnerStorage,
  options: ExecutionTargetDatabaseOptions = {},
): ExecutionTargetRepositories {
  migrateNamespaces(storage, [EXECUTION_TARGET_MIGRATIONS], options.now ?? (() => new Date()));
  return createExecutionTargetRepositories(storage, options);
}

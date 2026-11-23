import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import { TRADE_EXECUTION_MIGRATIONS } from "./migrationSets";
import type { RepositoryContext } from "./repositories/context";
import { DelegationRepository } from "./repositories/DelegationRepository";
import { ExecutionApprovalRepository } from "./repositories/ExecutionApprovalRepository";
import { LiveDeploymentRepository } from "./repositories/LiveDeploymentRepository";
import { MarkRepository } from "./repositories/MarkRepository";
import { RoutineTradeGrantRepository } from "./repositories/RoutineTradeGrantRepository";
import { RunClaimsRepository } from "./repositories/RunClaimsRepository";
import { TradingPolicyRepository } from "./repositories/TradingPolicyRepository";
import { VenueExecutionRepository } from "./repositories/VenueExecutionRepository";
import { WriteAuditRepository } from "./repositories/WriteAuditRepository";

/** trade-execution 自有表的 repository（`te_` 前缀，ADR-0327 §4）。交易执行环境的所有者 DO（`ExecutionOwner`）独占这份库。 */
export interface TradeExecutionRepositories {
  readonly delegations: DelegationRepository;
  readonly executions: VenueExecutionRepository;
  readonly tradingPolicy: TradingPolicyRepository;
  readonly approvals: ExecutionApprovalRepository;
  readonly audit: WriteAuditRepository;
  readonly runClaims: RunClaimsRepository;
  readonly marks: MarkRepository;
  readonly liveDeployments: LiveDeploymentRepository;
  readonly routineGrants: RoutineTradeGrantRepository;
}

export interface TradeExecutionDatabaseOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移（含 {@link TRADE_EXECUTION_MIGRATIONS}）的存储上装配 repository。 */
export function createTradeExecutionRepositories(
  storage: OwnerStorage,
  options: TradeExecutionDatabaseOptions = {},
): TradeExecutionRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    delegations: new DelegationRepository(ctx),
    executions: new VenueExecutionRepository(ctx),
    tradingPolicy: new TradingPolicyRepository(ctx),
    approvals: new ExecutionApprovalRepository(ctx),
    audit: new WriteAuditRepository(ctx),
    runClaims: new RunClaimsRepository(ctx),
    marks: new MarkRepository(ctx),
    liveDeployments: new LiveDeploymentRepository(ctx),
    routineGrants: new RoutineTradeGrantRepository(ctx),
  };
}

/**
 * 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。
 */
export function openTradeExecutionDatabase(
  storage: OwnerStorage,
  options: TradeExecutionDatabaseOptions = {},
): TradeExecutionRepositories {
  migrateNamespaces(storage, [TRADE_EXECUTION_MIGRATIONS], options.now ?? (() => new Date()));
  return createTradeExecutionRepositories(storage, options);
}

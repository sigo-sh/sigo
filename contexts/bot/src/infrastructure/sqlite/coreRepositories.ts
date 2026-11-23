import type { OwnerStorage } from "@sigla/do-sqlite";

import { uuidv7 } from "./ids";
import { AllowanceBucketRepository } from "./repositories/allowance/AllowanceBucketRepository";
import { AllowanceClaimRepository } from "./repositories/allowance/AllowanceClaimRepository";
import { EntitlementSnapshotRepository } from "./repositories/allowance/EntitlementSnapshotRepository";
import { RoutineAllowanceDayRepository } from "./repositories/allowance/RoutineAllowanceDayRepository";
import { ApprovalRepository } from "./repositories/ApprovalRepository";
import { AuditEventRepository } from "./repositories/AuditEventRepository";
import { BotRepository } from "./repositories/BotRepository";
import { ChannelRepository } from "./repositories/channel/ChannelRepository";
import type { RepositoryContext } from "./repositories/context";
import { LoadedToolRepository } from "./repositories/LoadedToolRepository";
import { ArchiveIndexRepository } from "./repositories/long-thread/ArchiveIndexRepository";
import { CompactionRepository } from "./repositories/long-thread/CompactionRepository";
import { ContextBudgetRepository } from "./repositories/long-thread/ContextBudgetRepository";
import { RunLabelRepository } from "./repositories/long-thread/RunLabelRepository";
import { ThinkTranscriptRepository } from "./repositories/long-thread/ThinkTranscriptRepository";
import { ThreadArchiveRepository } from "./repositories/long-thread/ThreadArchiveRepository";
import { ThreadIndexRepository } from "./repositories/long-thread/ThreadIndexRepository";
import { OwnerRepository } from "./repositories/OwnerRepository";
import { ProfileRepository } from "./repositories/ProfileRepository";
import { QuotaCounterRepository } from "./repositories/QuotaCounterRepository";
import { RunRepository } from "./repositories/RunRepository";
import { ThreadOverrideRepository } from "./repositories/ThreadOverrideRepository";
import { ThreadReactionRepository } from "./repositories/ThreadReactionRepository";
import { ThreadReplyRepository } from "./repositories/ThreadReplyRepository";
import { ThreadVersionRepository } from "./repositories/ThreadVersionRepository";
import { WsTicketRepository } from "./repositories/WsTicketRepository";

/**
 * 核心自有表（`bot_` 前缀）上的全部 repository（ADR-0327 §4）。能力 context 的仓储由各自的 `create<Ctx>Repositories` 出，组合根 `apps/bot`
 * 把它们与这一份合成所有者 DO 的 `OwnerStores`；核心用例只拿这一份，要能力 context 的事实走端口。
 */
export interface CoreRepositories {
  readonly owner: OwnerRepository;
  readonly allowance: AllowanceBucketRepository;
  readonly allowanceClaims: AllowanceClaimRepository;
  readonly routineAllowance: RoutineAllowanceDayRepository;
  readonly entitlement: EntitlementSnapshotRepository;
  readonly profile: ProfileRepository;
  readonly bots: BotRepository;
  readonly runs: RunRepository;
  readonly quota: QuotaCounterRepository;
  readonly wsTickets: WsTicketRepository;
  readonly loadedTools: LoadedToolRepository;
  readonly contextBudget: ContextBudgetRepository;
  readonly compactions: CompactionRepository;
  readonly approvals: ApprovalRepository;
  readonly audit: AuditEventRepository;
  readonly threadVersions: ThreadVersionRepository;
  /** 线程里的回复引用与表情回应（SIG-250）。 */
  readonly threadReplies: ThreadReplyRepository;
  readonly threadReactions: ThreadReactionRepository;
  /** 线程消息的编辑 / 撤回覆写（SIG-256）。 */
  readonly threadOverrides: ThreadOverrideRepository;
  readonly threadArchive: ThreadArchiveRepository;
  readonly threadIndex: ThreadIndexRepository;
  /** 冷归档的位置索引与 R2 删除待办（ADR-0328）。 */
  readonly archiveIndex: ArchiveIndexRepository;
  /** Think 私有表（热尾）的读写：搬家、回读对账、留存粗筛（ADR-0242 §1 接受此依赖）。 */
  readonly thinkTranscript: ThinkTranscriptRepository;
  readonly runLabels: RunLabelRepository;
  /** Channel 身份、bot ↔ Telegram topic、从 Channel 发起的轮次（SIGLA-2467，ADR-0306）。 */
  readonly channels: ChannelRepository;
}

export interface CoreRepositoryOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移的所有者存储上装配核心的 repository。 */
export function createCoreRepositories(
  storage: OwnerStorage,
  options: CoreRepositoryOptions = {},
): CoreRepositories {
  const now = options.now ?? (() => new Date());
  const ctx: RepositoryContext = {
    storage,
    now,
    newId: options.newId ?? (() => uuidv7(now())),
  };
  return {
    owner: new OwnerRepository(ctx),
    allowance: new AllowanceBucketRepository(ctx),
    allowanceClaims: new AllowanceClaimRepository(ctx),
    routineAllowance: new RoutineAllowanceDayRepository(ctx),
    entitlement: new EntitlementSnapshotRepository(ctx),
    profile: new ProfileRepository(ctx),
    bots: new BotRepository(ctx),
    runs: new RunRepository(ctx),
    quota: new QuotaCounterRepository(ctx),
    wsTickets: new WsTicketRepository(ctx),
    loadedTools: new LoadedToolRepository(ctx),
    contextBudget: new ContextBudgetRepository(ctx),
    compactions: new CompactionRepository(ctx),
    approvals: new ApprovalRepository(ctx),
    audit: new AuditEventRepository(ctx),
    threadVersions: new ThreadVersionRepository(ctx),
    threadReplies: new ThreadReplyRepository(ctx),
    threadReactions: new ThreadReactionRepository(ctx),
    threadOverrides: new ThreadOverrideRepository(ctx),
    threadArchive: new ThreadArchiveRepository(ctx),
    threadIndex: new ThreadIndexRepository(ctx),
    archiveIndex: new ArchiveIndexRepository(ctx),
    thinkTranscript: new ThinkTranscriptRepository(ctx),
    runLabels: new RunLabelRepository(ctx),
    channels: new ChannelRepository(ctx),
  };
}

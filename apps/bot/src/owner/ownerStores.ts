import {
  createCoreRepositories,
  uuidv7,
  type CoreRepositories,
  type OwnerStorage,
} from "@sigla/bot/server";
import {
  createConnectorsRepositories,
  type ConnectorsRepositories,
} from "@sigla/connectors/server";
import {
  createExecutionTargetRepositories,
  type ExecutionTargetRepositories,
} from "@sigla/execution-target/server";
import {
  createModelAccessRepositories,
  type ModelAccessRepositories,
} from "@sigla/model-access/server";
import { createRoutinesRepositories, type RoutinesRepositories } from "@sigla/routines/server";
import {
  createSkillsRepositories,
  officialPreinstalledKeys,
  type SkillHostPort,
  type SkillsRepositories,
} from "@sigla/skills/server";

// 所有者 DO 的存储组合（ADR-0327 §4 规则四）：核心与每个能力 context 各出自己的 repository（各自表前缀、各自迁移集），组合根在同一份已迁移的
// 存储上把它们合成 `OwnerStores`，并接上能力 context 声明、要读核心表的宿主端口（skills 的 `SkillHostPort`）。跨 context 的同事务写由组合根的
// 编排开 `transactionSync` 调多个仓储。

/** 所有者 DO 的全部 repository：核心 + 五个能力 context，键名不重叠（重叠即编译期覆盖，见 `createOwnerStores` 的展开顺序）。 */
export type OwnerStores = CoreRepositories &
  ModelAccessRepositories &
  ConnectorsRepositories &
  SkillsRepositories &
  RoutinesRepositories &
  ExecutionTargetRepositories;

export interface OwnerStoresOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** 在一份已迁移的所有者存储上装配全部 repository（测试与脚手架也走这里；DO 构造走 {@link assembleOwnerStores}）。 */
export function createOwnerStores(
  storage: OwnerStorage,
  options: OwnerStoresOptions = {},
): OwnerStores {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => uuidv7(now()));
  const core = createCoreRepositories(storage, { now, newId });
  const routines = createRoutinesRepositories(storage, { now, newId });
  return {
    ...core,
    ...createModelAccessRepositories(storage, { now, newId }),
    ...createConnectorsRepositories(storage, { now, newId }),
    ...createSkillsRepositories(storage, { host: skillHostOf(core), now, newId }),
    ...routines,
    ...createExecutionTargetRepositories(storage, { now, newId }),
  };
}

/**
 * DO 构造（组合根）先 `migrateNamespaces` 再调它：装配 repository 并做开库期的数据补齐；调用方须包在 `ctx.blockConcurrencyWhile` 里。
 */
export function assembleOwnerStores(
  storage: OwnerStorage,
  options: OwnerStoresOptions = {},
): OwnerStores {
  const stores = createOwnerStores(storage, options);
  // 官方 skill 全员预置（ADR-0307 §10，SIGLA-2494）：新所有者首次开库与存量所有者下次开库同一入口，每个 key 只补一次（撞名跳过）
  stores.skills.preinstallOfficial(officialPreinstalledKeys());
  return stores;
}

/**
 * `@sigla/skills` 要问核心的事实（ADR-0327 规则一：skills 声明端口、组合根实现并注入）：Bot 名单、所有者级审计落点、Run 的 skill 加载记录、
 * 线程是否还在。与 skills 的 repository 同一份存储、同事务。
 */
function skillHostOf(core: CoreRepositories): SkillHostPort {
  return {
    botsExist: (botIds) => core.bots.allExist(botIds),
    recordAudit: (stage, detail, at) => core.audit.appendOwnerEventAt(stage, detail, at),
    recentlyLoadedSkills: (botId) => core.runs.recentlyLoadedSkills(botId),
    conversationAlive: (botId, threadId) => core.bots.conversationAlive(botId, threadId),
  };
}

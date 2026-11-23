import { migrateNamespaces, type OwnerStorage } from "@sigla/do-sqlite";

import { officialPreinstalledKeys } from "../../domain/skills/official/officialSkills";
import type { SkillHostPort } from "../../domain/skills/skillHostPorts";
import { SKILLS_MIGRATIONS } from "./migrationSets";
import type { RepositoryContext } from "./repositories/context";
import { SkillRepository } from "./repositories/skills/SkillRepository";

/** skills 自有表的 repository（`skill_` 前缀，ADR-0327 §4）。所有者 DO 的组合根把它并进自己的库。 */
export interface SkillsRepositories {
  readonly skills: SkillRepository;
}

export interface SkillsDatabaseOptions {
  /** 宿主（核心 bot）事实端口：Bot 名单、审计落点、Run 加载记录。组合根注入。 */
  readonly host: SkillHostPort;
  /** Routine 钉住的 skill 版本（保留裁剪不裁钉住的版本）；缺省无钉住。 */
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** 物理存储上限（字节）：缺省即代码常量，只给测试调小。 */
  readonly storageBytesLimit?: number;
}

/** 在一份已迁移（含 {@link SKILLS_MIGRATIONS}）的存储上装配 repository。 */
export function createSkillsRepositories(
  storage: OwnerStorage,
  options: SkillsDatabaseOptions,
): SkillsRepositories {
  const ctx: RepositoryContext = {
    storage,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return {
    skills: new SkillRepository(ctx, {
      host: options.host,
      ...(options.storageBytesLimit === undefined
        ? {}
        : { storageBytesLimit: options.storageBytesLimit }),
    }),
  };
}

/** 只迁本 context 的集再开库：单 context 的测试与脚手架入口。所有者 DO 的迁移集由组合根统一组合，不走这里。 */
export function openSkillsDatabase(
  storage: OwnerStorage,
  options: SkillsDatabaseOptions,
): SkillsRepositories {
  migrateNamespaces(storage, [SKILLS_MIGRATIONS], options.now ?? (() => new Date()));
  const repositories = createSkillsRepositories(storage, options);
  // 官方 skill 全员预置（ADR-0307 §10，SIGLA-2494）：新所有者首次开库与存量所有者下次开库同一入口，每个 key 只补一次（撞名跳过）
  repositories.skills.preinstallOfficial(officialPreinstalledKeys());
  return repositories;
}

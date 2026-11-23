import type { OwnerStorage } from "@sigla/do-sqlite";

/** 每个 repository 共享的依赖：存储 + 时钟 + ID 生成（测试注入固定值）。 */
export interface RepositoryContext {
  readonly storage: OwnerStorage;
  readonly now: () => Date;
  readonly newId: () => string;
}

import type { ComputerSpace, SpaceRepository } from "./computer-spaces.ts";
import { worktreeName } from "./worktree-rows.ts";

// 工作树入口（SIGO-199）：当前 Space 的实际仓库里有哪些检出、哪个检出已经有 Space。
// 侧栏不再画磁盘工作树子行（ADR-0019），入口按仓库投影的 `worktrees` 列出真实检出：
// 已有 Space 的直接进入该 Space，不再开 shell；没有 Space 的以该检出目录新建 Space。

/** 一个可选检出：路径、展示名、分支，以及落在它上面的 Space。 */
export interface WorktreeChoice {
  /** 仓库投影里的工作树路径，也是新建 Space 的 folder 和新建工作树的基准。 */
  path: string;
  /** 目录名；主检出也用目录名，另由 `main` 标出。 */
  name: string;
  /** 该检出的分支；分离 HEAD 时是短提交号，读不到时为空。 */
  branch: string;
  /** 仓库的主检出（`git worktree list` 的第一个）。 */
  main: boolean;
  /** 已经落在这个检出上的 Space；没有时为空。 */
  space: ComputerSpace | undefined;
}

function trimPath(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

/** 这个检出上已有的 Space：同一目标 core、仓库投影里 Space 实际所在的检出路径相同。 */
export function spaceAtCheckout(
  spaces: readonly ComputerSpace[],
  coreId: string,
  path: string,
): ComputerSpace | undefined {
  const target = trimPath(path);
  return spaces.find(
    ({ coreId: owner, repository }) =>
      owner === coreId && repository !== undefined && trimPath(repository.path) === target,
  );
}

/** 仓库里的全部检出，主检出在前；每个标出已有 Space（按侧栏当前顺序取第一个）。 */
export function worktreeChoices(
  repository: SpaceRepository | undefined,
  spaces: readonly ComputerSpace[],
  coreId: string,
): WorktreeChoice[] {
  if (!repository) return [];
  return repository.worktrees.map((worktree, index) => ({
    path: worktree.path,
    name: worktreeName(worktree.path),
    branch: worktree.branch ?? worktree.head ?? "",
    main: index === 0,
    space: spaceAtCheckout(spaces, coreId, worktree.path),
  }));
}

/**
 * 新建工作树的基准检出：优先当前 Space 实际所在的检出，它不在工作树列表里时退回主检出。
 * 新建的分支从这个检出的 HEAD 创建，与环境已有的 newWorktree 语义一致。
 */
export function worktreeBase(
  repository: SpaceRepository | undefined,
  choices: readonly WorktreeChoice[],
): WorktreeChoice | undefined {
  if (!repository) return undefined;
  return choices.find(({ path }) => trimPath(path) === trimPath(repository.path)) ?? choices[0];
}

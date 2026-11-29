import type { ComputerSpace, SpaceRepository } from "./computer-spaces.ts";
import { cwdInWorktree, worktreeName } from "./worktree-rows.ts";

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

/**
 * 这个检出上已有的 Space：同一目标 core、仓库投影里 Space 实际所在的检出路径相同。
 * 投影这一轮算不出时（目录暂不可读、git 超时）退回 Space 的 `folder` 判断，避免把它当成没有 Space
 * 又建一个（SIGO-199 review K4）。
 */
export function spaceAtCheckout(
  spaces: readonly ComputerSpace[],
  coreId: string,
  path: string,
): ComputerSpace | undefined {
  const target = trimPath(path);
  return spaces.find(({ coreId: owner, repository, folder }) => {
    if (owner !== coreId) return false;
    if (repository) return trimPath(repository.path) === target;
    return folder ? cwdInWorktree(folder, path) : false;
  });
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

/** 一次工作树手势的创建 id：同一请求内容（检出或工作树名字/分支）的重试复用，换请求就换新 id。 */
export interface CreationGesture {
  key: string;
  id: string;
}

function gestureKey(request: { path: string; name?: string; branch?: string }): string {
  return JSON.stringify([request.path, request.name ?? "", request.branch ?? ""]);
}

/**
 * 请求内容不变时复用上一次的 creation id，内容变了就换新的（SIGO-199 review K5）：
 * 上次其实已经落位只是响应丢失时，用户改选另一个检出也不会用同一个 id 静默导航回旧 Space。
 */
export function gestureCreation(
  previous: CreationGesture | undefined,
  request: { path: string; name?: string; branch?: string },
  newId: () => string = () => crypto.randomUUID(),
): CreationGesture {
  const key = gestureKey(request);
  return previous?.key === key ? previous : { key, id: newId() };
}

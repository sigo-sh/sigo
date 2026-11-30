import type { RepositoryProjection } from "@sigo/environment/contract";

// 窗格副标题里的 worktree 名，以及「这个 cwd 在哪个工作树里」的路径判断。
// 仓库投影只给工作树路径和分支（ADR-0009）；SIGO-198 起侧栏按检出归组，不再为磁盘上的工作树画子行。

/** cwd 是否落在工作树目录内；按路径段比较，`/a/repo-other` 不算 `/a/repo`。 */
export function cwdInWorktree(cwd: string, path: string): boolean {
  const root = path.replace(/\/+$/, "");
  return root !== "" && (cwd === root || cwd.startsWith(`${root}/`));
}

/** 工作树目录名；路径末尾的斜杠忽略。 */
export function worktreeName(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return (index === -1 ? trimmed : trimmed.slice(index + 1)) || path;
}

/** 终端 cwd 所在工作树的展示名；不在任何工作树里或没有投影时为空。 */
export function worktreeNameAt(
  projection: RepositoryProjection | undefined,
  cwd: string | null | undefined,
): string | undefined {
  if (!projection || !cwd) return undefined;
  const worktree = projection.worktrees.find(({ path }) => cwdInWorktree(cwd, path));
  return worktree && worktreeName(worktree.path);
}

import type { RepositoryProjection, RepositoryWorktree } from "@sigo/environment/contract";
import {
  inboxGroupOf,
  type AgentState,
  type InboxEntry,
  type InboxGroup,
} from "@sigo/terminals/contract";

// F5b（SIGO-109）：当前 Space 下的 worktree 子行，以及窗格副标题里的 worktree 名。
// 仓库投影只给工作树路径和分支（ADR-0009）；状态点由前端从 Inbox 取 cwd 落在该工作树里的终端，
// 按「等你处理 > 出错 > 进行中」取最高的一个。没有这类终端就不显示点。

/** Space 行下面的一行 worktree；主工作树由 Space 行本身代表，不进子行。 */
export interface WorktreeRow {
  path: string;
  /** 工作树目录名（画板里 Space 行下方的短名，例如 `sigo-13`）。 */
  name: string;
  /** 分支名；分离 HEAD 时是 7 位短提交号。 */
  branch: string;
  /** 状态点分组：等你处理 / 进行中；工作树里没有相关终端时为 undefined。 */
  status?: InboxGroup | undefined;
}

/** 只参与状态点排序的三个 agent 状态：等你处理 > 出错 > 进行中。 */
function statePriority(state: AgentState | null): number | undefined {
  switch (state) {
    case "blocked":
      return 0;
    case "error":
      return 1;
    case "working":
      return 2;
    default:
      return undefined;
  }
}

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

/** 当前 Space 的 worktree 子行（不含主工作树），状态点取该工作树里最高的 agent 状态。 */
export function spaceWorktrees(
  worktrees: readonly RepositoryWorktree[],
  entries: readonly InboxEntry[],
  core: { environmentId: string; coreId: string },
): WorktreeRow[] {
  const [main, ...linked] = worktrees;
  if (!main) return [];
  return linked.map((worktree) => {
    let rank = Number.POSITIVE_INFINITY;
    let status: InboxGroup | undefined;
    for (const entry of entries) {
      if (
        entry.reference.environmentId !== core.environmentId ||
        entry.reference.coreId !== core.coreId ||
        !entry.cwd ||
        !cwdInWorktree(entry.cwd, worktree.path)
      )
        continue;
      const priority = statePriority(entry.state);
      if (priority === undefined || priority >= rank) continue;
      rank = priority;
      status = inboxGroupOf(entry.state);
    }
    const row: WorktreeRow = {
      path: worktree.path,
      name: worktreeName(worktree.path),
      branch: worktree.branch ?? worktree.head ?? worktreeName(worktree.path),
    };
    if (status) row.status = status;
    return row;
  });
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

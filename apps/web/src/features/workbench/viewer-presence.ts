import type { RepositoryProjection } from "@sigo/environment/contract";
import type { ControlHolder } from "@sigo/terminals/contract";

import { holderName } from "./pane-status.ts";
import { cwdInWorktree, worktreeName } from "./worktree-rows.ts";

// G7（SIGO-115）：标签栏的「iPhone 正在查看」和状态栏的内容。
// 在场投影由环境（Companion、桌面宿主）随受信查看流的控制事件下发，每个窗格各自收到「除了自己还有谁在看」；
// 标签栏把选中标签里各窗格的查看者合在一起。

/** 选中标签里各窗格的查看者合成一份展示名，按出现先后去重。 */
export function viewerNames(
  viewers: Iterable<readonly ControlHolder[]>,
  desktop: boolean,
): string[] {
  const names = new Set<string>();
  for (const pane of viewers) for (const viewer of pane) names.add(holderName(viewer, desktop));
  return [...names];
}

/** "iPhone is observing", "iPhone and iPad are observing", "iPhone and 2 other devices are observing"; undefined if empty. */
export function viewersLabel(names: readonly string[]): string | undefined {
  const [first, second] = names;
  if (!first) return undefined;
  if (names.length === 1) return `${first} is observing`;
  if (names.length === 2 && second) return `${first} and ${second} are observing`;
  return `${first} and ${names.length - 1} other devices are observing`;
}

/** Status bar online computer count. */
export function onlineLabel(count: number): string {
  return count === 1 ? "1 computer online" : `${count} computers online`;
}

/**
 * 状态栏里焦点终端的「worktree · 分支」：cwd 落在仓库投影的哪个工作树里，写它的目录名和分支
 * （分离 HEAD 时是短提交号）。不在任何工作树里、或没有仓库投影时为空。
 */
export function focusedBranchLabel(
  projection: RepositoryProjection | undefined,
  cwd: string | null | undefined,
): string | undefined {
  if (!projection || !cwd) return undefined;
  // 嵌套的工作树（主工作树目录里放着链接工作树）取路径最长的那个。
  const worktree = projection.worktrees
    .filter(({ path }) => cwdInWorktree(cwd, path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!worktree) return undefined;
  const branch = worktree.branch ?? worktree.head;
  const name = worktreeName(worktree.path);
  return branch ? `${name} · ${branch}` : name;
}

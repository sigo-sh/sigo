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

/** 名字以西文结尾时后面空一格再接中文（「iPhone 正在查看」），中文名直接接。 */
function spaced(name: string): string {
  return `${name}${/[!-~]$/.test(name) ? " " : ""}`;
}

/** 「iPhone 正在查看」「iPhone、iPad 正在查看」「iPhone 等 3 台设备正在查看」；没人在看时为空。 */
export function viewersLabel(names: readonly string[]): string | undefined {
  const [first, second] = names;
  if (!first) return undefined;
  if (names.length === 1) return `${spaced(first)}正在查看`;
  if (names.length === 2 && second) return `${first}、${spaced(second)}正在查看`;
  return `${spaced(first)}等 ${names.length} 台设备正在查看`;
}

/** 状态栏的「N 台电脑在线」。 */
export function onlineLabel(count: number): string {
  return `${count} 台电脑在线`;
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

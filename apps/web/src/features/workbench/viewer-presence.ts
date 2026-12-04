import type { RepositoryProjection } from "@sigo/environment/contract";
import type { ControlHolder } from "@sigo/terminals/contract";

import { holderName } from "./pane-status.ts";
import { cwdInWorktree, worktreeName } from "./worktree-rows.ts";

// G7 (SIGO-115): tab bar "iPhone is observing" pill and status bar content.
// Presence projections are delivered by the environment (Companion or desktop host) alongside trusted viewer control events,
// giving each pane the other observers besides itself; the tab bar combines observers across panes in the selected tab.

/** Merge observer display names across panes in the selected tab, deduplicated in order of appearance. */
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
 * Status bar "worktree - branch" label for the focused terminal: matches cwd against repository projection
 * worktrees and formats the directory name and branch (or short commit hash on detached HEAD).
 * Returns undefined when outside any worktree or without a repository projection.
 */
export function focusedBranchLabel(
  projection: RepositoryProjection | undefined,
  cwd: string | null | undefined,
): string | undefined {
  if (!projection || !cwd) return undefined;
  // For nested worktrees (a linked worktree inside the main worktree), pick the longest matching path.
  const worktree = projection.worktrees
    .filter(({ path }) => cwdInWorktree(cwd, path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!worktree) return undefined;
  const branch = worktree.branch ?? worktree.head;
  const name = worktreeName(worktree.path);
  return branch ? `${name} · ${branch}` : name;
}

import {
  newWorktreeSchema,
  type LayoutIntent,
  type NewWorktree,
  type TerminalPlacement,
} from "@sigo/layout/contract";

import type { ComputerSpace } from "./computer-spaces.ts";
import { cwdInWorktree, worktreeName } from "./worktree-rows.ts";

// 新建终端弹窗（DeskNewTerminal，ADR-0008）的纯逻辑：可选的落点、运行预设、放置方式，以及拼出 create-terminal intent。

/** 「在哪里」的一个选项：某个 Space 的某个工作树；Space 没有所在仓库时只有一项，开在环境用户的主目录。 */
export interface TerminalTarget {
  /** 选项的本地键（core、Space、工作树），只用于界面。 */
  key: string;
  coreId: string;
  spaceId: string;
  spaceName: string;
  /** 环境给出的工作树标识（仓库投影里的工作树路径）；没有仓库时为 null。 */
  worktree: string | null;
  /** 工作树目录名；没有仓库时为空。 */
  worktreeName: string | undefined;
  /** 工作树当前分支（分离 HEAD 时是短提交号）；没有仓库时为空。 */
  branch: string | undefined;
}

/** 这台电脑上所有 Space 的落点：有仓库的 Space 每个工作树一项（主工作树在前），没有仓库的 Space 一项。 */
export function terminalTargets(spaces: readonly ComputerSpace[]): TerminalTarget[] {
  return spaces.flatMap(({ coreId, spaceId, name, repository }): TerminalTarget[] => {
    const base = { coreId, spaceId, spaceName: name };
    if (!repository?.worktrees.length)
      return [
        {
          ...base,
          key: `${coreId}\n${spaceId}\n`,
          worktree: null,
          worktreeName: undefined,
          branch: undefined,
        },
      ];
    return repository.worktrees.map((worktree) => ({
      ...base,
      key: `${coreId}\n${spaceId}\n${worktree.path}`,
      worktree: worktree.path,
      worktreeName: worktreeName(worktree.path),
      branch: worktree.branch ?? worktree.head ?? undefined,
    }));
  });
}

/**
 * 弹窗打开时默认的落点：当前 Space 里焦点窗格终端所在的工作树；不在任何工作树里时取该 Space 的第一项
 * （主工作树），没有当前 Space 时取第一项。
 */
export function defaultTarget(
  targets: readonly TerminalTarget[],
  current: { coreId: string; spaceId: string; cwd?: string | undefined } | undefined,
): TerminalTarget | undefined {
  const inSpace = current
    ? targets.filter(
        ({ coreId, spaceId }) => coreId === current.coreId && spaceId === current.spaceId,
      )
    : [];
  const cwd = current?.cwd;
  return (
    (cwd ? inSpace.find(({ worktree }) => worktree && cwdInWorktree(cwd, worktree)) : undefined) ??
    inSpace[0] ??
    targets[0]
  );
}

export const RUN_PRESETS = [
  { id: "claude", label: "claude", command: "claude" },
  { id: "codex", label: "codex", command: "codex" },
  { id: "opencode", label: "opencode", command: "opencode" },
  { id: "shell", label: "shell", command: "" },
] as const;
export type RunPresetId = (typeof RUN_PRESETS)[number]["id"];

export function isRunPresetId(value: unknown): value is RunPresetId {
  return RUN_PRESETS.some(({ id }) => id === value);
}

/** 命令框正好是某个预设的命令时，该预设算选中；改成别的文字就是自定义命令，四个都不选。 */
export function presetOf(command: string): RunPresetId | undefined {
  const trimmed = command.trim();
  return RUN_PRESETS.find((preset) => preset.command === trimmed)?.id;
}

export type PlacementChoice = "tab" | "right" | "down";

/** 焦点窗格：拆分只作用于当前 Space 里当前标签的焦点窗格。 */
export interface FocusedPane {
  coreId: string;
  spaceId: string;
  tabId: string;
  paneId: string;
}

/** 选中的落点能不能拆分：落点要是焦点窗格所在的 Space。 */
export function canSplit(target: TerminalTarget | undefined, focused: FocusedPane | undefined) {
  return Boolean(
    target && focused && target.coreId === focused.coreId && target.spaceId === focused.spaceId,
  );
}

/** 拼出 create-terminal intent；拆分但焦点窗格不在这个 Space 时返回 undefined。 */
export function createTerminalIntent({
  id,
  target,
  placement,
  focused,
  command,
  name,
  newWorktree,
}: {
  id: string;
  target: TerminalTarget;
  placement: PlacementChoice;
  focused: FocusedPane | undefined;
  command: string;
  name: string;
  /** 要新建的 worktree（分支从 target 的工作树的 HEAD 创建）；target 没有仓库时不能新建。 */
  newWorktree?: NewWorktree | undefined;
}): Extract<LayoutIntent, { kind: "create-terminal" }> | undefined {
  if (newWorktree && target.worktree === null) return undefined;
  let where: TerminalPlacement;
  if (placement === "tab") where = { kind: "tab", spaceId: target.spaceId };
  else if (focused && canSplit(target, focused))
    where = {
      kind: "split",
      spaceId: focused.spaceId,
      tabId: focused.tabId,
      paneId: focused.paneId,
      direction: placement,
    };
  else return undefined;
  const trimmed = command.trim();
  const task = name.trim();
  return {
    kind: "create-terminal",
    id,
    placement: where,
    run: trimmed ? { kind: "command", command: trimmed } : { kind: "shell" },
    worktree: target.worktree,
    ...(newWorktree && { newWorktree }),
    ...(task && { name: task }),
  };
}

/** 新建 worktree 的草稿：名字必填，分支留空时用名字。 */
export interface WorktreeDraft {
  name: string;
  branch: string;
}

/**
 * 草稿能不能发：返回要发的 newWorktree，或者给用户看的问题。名字和分支名的粗筛与线上 schema 同一份规则，
 * 分支名最终由环境用 `git check-ref-format --branch` 定论。
 */
export function parseWorktreeDraft(
  draft: WorktreeDraft,
): { newWorktree: NewWorktree } | { problem: string } {
  const name = draft.name.trim();
  const branch = draft.branch.trim() || name;
  if (!name) return { problem: "给新 worktree 起个名字。" };
  const parsed = newWorktreeSchema.safeParse({ name, branch });
  if (parsed.success) return { newWorktree: parsed.data };
  return parsed.error.issues.some(({ path }) => path[0] === "name")
    ? { problem: WORKTREE_FAILURES.invalid_worktree_name }
    : { problem: WORKTREE_FAILURES.invalid_branch };
}

/** 环境拒绝新建终端时的错误码（companion 的 WORKTREE_REJECTIONS）对应的提示。 */
export const WORKTREE_FAILURES = {
  invalid_worktree: "这个 worktree 已经不在了，请重新选择。",
  invalid_worktree_name: "worktree 名字只能用小写字母、数字、- 和 _，最多 32 位。",
  invalid_branch: "分支名不合法，换一个试试。",
  worktree_exists: "同名的 worktree 目录或分支已经存在，换个名字。",
  worktree_failed: "worktree 没有建成，请重试。",
} as const;

export function worktreeFailure(code: unknown): string | undefined {
  return Object.entries(WORKTREE_FAILURES).find(([key]) => key === code)?.[1];
}

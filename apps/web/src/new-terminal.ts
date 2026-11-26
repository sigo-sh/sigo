import type { LayoutIntent, TerminalPlacement } from "@sigo/layout/contract";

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
}: {
  id: string;
  target: TerminalTarget;
  placement: PlacementChoice;
  focused: FocusedPane | undefined;
  command: string;
  name: string;
}): Extract<LayoutIntent, { kind: "create-terminal" }> | undefined {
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
    ...(task && { name: task }),
  };
}

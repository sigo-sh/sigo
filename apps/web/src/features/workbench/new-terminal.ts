import type { LocalCoreStatus } from "@sigo/environment/contract";
import type { LayoutView } from "@sigo/layout/client";
import {
  newWorktreeSchema,
  type LayoutIntent,
  type LayoutNode,
  type NewWorktree,
  type TerminalPlacement,
} from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";

import type { ComputerSpace } from "./computer-spaces.ts";
import type { Computer } from "./computers.ts";
import { cwdInWorktree, worktreeName } from "./worktree-rows.ts";

// 新建终端弹窗（DeskNewTerminal，ADR-0008）的纯逻辑：可选的落点、运行预设、放置方式，以及拼出 create-terminal intent。

/** 落点所在的电脑：桌面登录账号后可以是账号下任一台在线电脑（F6b），Web 上只有当前这台。 */
export interface TargetComputer {
  environmentId: string;
  name: string;
}

/** 弹窗里可选的一台电脑：电脑名、core 列表，以及可选的本机 core 会话状态（用于结果未知后的核对）。 */
export interface DialogComputer extends TargetComputer {
  cores: TerminalDirectory["cores"];
  coreStatus?: LocalCoreStatus | undefined;
}

/**
 * 弹窗可选的电脑：主区那台在最前（用它最新的目录），其余是侧栏里在线、读得到目录且有 core 的电脑。
 * 等批准、被拒、离线的电脑不列：那台电脑不会接受本设备的布局 intent。
 */
export function dialogComputers(
  current: TerminalDirectory,
  computers: readonly Computer[],
): DialogComputer[] {
  const listed = computers.find(({ environmentId }) => environmentId === current.environmentId);
  const others = computers.flatMap(({ environmentId, name, status, directory }) =>
    environmentId !== current.environmentId && status === "online" && directory?.cores.length
      ? [
          {
            environmentId,
            name,
            cores: directory.cores,
            ...(directory.coreStatus && { coreStatus: directory.coreStatus }),
          },
        ]
      : [],
  );
  return [
    {
      environmentId: current.environmentId,
      name: listed?.name || current.name || "This computer",
      cores: current.cores,
      ...(current.coreStatus && { coreStatus: current.coreStatus }),
    },
    ...others,
  ];
}

/** 「在哪里」的一个选项：某台电脑上某个 Space 的某个工作树；Space 没有所在仓库时只有一项，开在环境用户的主目录。 */
export interface TerminalTarget {
  /** 选项的本地键（电脑、core、Space、工作树），只用于界面。 */
  key: string;
  environmentId: string;
  /** 电脑名，面包屑第一段。 */
  computer: string;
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

/** 一台电脑上所有 Space 的落点：有仓库的 Space 每个工作树一项（主工作树在前），没有仓库的 Space 一项。 */
export function terminalTargets(
  computer: TargetComputer,
  spaces: readonly ComputerSpace[],
): TerminalTarget[] {
  const { environmentId, name: computerName } = computer;
  return spaces.flatMap(({ coreId, spaceId, name, repository }): TerminalTarget[] => {
    const base = { environmentId, computer: computerName, coreId, spaceId, spaceName: name };
    const prefix = `${environmentId}\n${coreId}\n${spaceId}\n`;
    if (!repository?.worktrees.length)
      return [
        {
          ...base,
          key: prefix,
          worktree: null,
          worktreeName: undefined,
          branch: undefined,
        },
      ];
    return repository.worktrees.map((worktree) => ({
      ...base,
      key: prefix + worktree.path,
      worktree: worktree.path,
      worktreeName: worktreeName(worktree.path),
      branch: worktree.branch ?? worktree.head ?? undefined,
    }));
  });
}

/** 打开弹窗时所在的位置：主区那台电脑上的 Space，以及焦点窗格终端的 cwd。 */
export interface CurrentPlace {
  environmentId: string;
  coreId: string;
  spaceId: string;
  cwd?: string | undefined;
}

function samePlace(
  a: { environmentId: string; coreId: string; spaceId: string },
  b: { environmentId: string; coreId: string; spaceId: string },
) {
  return a.environmentId === b.environmentId && a.coreId === b.coreId && a.spaceId === b.spaceId;
}

/**
 * 弹窗打开时默认的落点：当前 Space 里焦点窗格终端所在的工作树；不在任何工作树里时取该 Space 的第一项
 * （主工作树），没有当前 Space 时取第一项（主区那台电脑排在最前）。
 */
export function defaultTarget(
  targets: readonly TerminalTarget[],
  current: CurrentPlace | undefined,
): TerminalTarget | undefined {
  const inSpace = current ? targets.filter((target) => samePlace(target, current)) : [];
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

/** 焦点窗格：拆分只作用于主区那台电脑当前 Space 里当前标签的焦点窗格。 */
export interface FocusedPane {
  environmentId: string;
  coreId: string;
  spaceId: string;
  tabId: string;
  paneId: string;
}

/** 选中的落点能不能拆分：落点要是焦点窗格所在的 Space（同一台电脑）。 */
export function canSplit(target: TerminalTarget | undefined, focused: FocusedPane | undefined) {
  return Boolean(target && focused && samePlace(target, focused));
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
  if (!name) return { problem: "Enter a name for the new worktree." };
  const parsed = newWorktreeSchema.safeParse({ name, branch });
  if (parsed.success) return { newWorktree: parsed.data };
  return parsed.error.issues.some(({ path }) => path[0] === "name")
    ? { problem: WORKTREE_FAILURES.invalid_worktree_name }
    : { problem: WORKTREE_FAILURES.invalid_branch };
}

/** 环境拒绝新建终端时的错误码（companion 的 WORKTREE_REJECTIONS）对应的提示。 */
export const WORKTREE_FAILURES = {
  invalid_worktree: "This worktree no longer exists. Choose another one.",
  invalid_worktree_name:
    "Worktree name must use lowercase letters, numbers, -, and _ (up to 32 characters).",
  invalid_branch: "Invalid branch name. Try another one.",
  worktree_exists:
    "A worktree directory or branch with that name already exists. Choose another name.",
  worktree_failed: "Could not create worktree. Please try again.",
} as const;

export function worktreeFailure(code: unknown): string | undefined {
  return Object.entries(WORKTREE_FAILURES).find(([key]) => key === code)?.[1];
}

/**
 * 落点所在电脑不让本设备新建终端时的错误码（Companion 的 control_denied、会话失效，以及桌面主进程转发另一台电脑时的
 * 接入失败码）对应的提示。
 */
const ACCESS_FAILURES: Readonly<Record<string, string>> = {
  control_denied: "This computer does not allow this device to create terminals.",
  session_required: "This computer does not allow this device to create terminals.",
  approval_pending:
    "This computer has not approved this device yet. Approve it before creating terminals.",
  approval_denied: "This computer rejected this device.",
  device_revoked: "This computer revoked this device.",
  grant_rejected: "This computer rejected this device.",
  not_in_account: "This computer is no longer in your account.",
  computer_unreachable: "Could not reach this computer. Try again later.",
};

/** 新建终端被拒时给用户看的提示；未知码返回 undefined（弹窗用通用的「没有建成」）。 */
export function createFailure(code: unknown): string | undefined {
  if (typeof code !== "string") return undefined;
  return (
    worktreeFailure(code) ??
    (Object.hasOwn(ACCESS_FAILURES, code) ? ACCESS_FAILURES[code] : undefined)
  );
}

/** 写操作发出后丢失回执时保留的待核对创建意图（SIGO-260）。 */
export interface PendingTerminalCreation {
  readonly requestSeq: number;
  readonly startedGeneration: number | undefined;
  readonly baselineSyncedAt?: number | undefined;
  readonly knownAddresses: readonly string[];
  readonly environmentId: string;
  readonly coreId: string;
  readonly spaceId: string;
  readonly tabId: string | undefined;
  readonly paneId: string;
  readonly name: string | undefined;
  readonly layoutVersion: number;
}

export type TerminalCreationReconciliation =
  | { readonly status: "checking" }
  | {
      readonly status: "found_in_layout";
      readonly paneId: string;
      readonly tabId: string | undefined;
      readonly address: string | undefined;
    }
  | {
      readonly status: "found_in_directory";
      readonly address: string;
      readonly title: string;
    }
  | { readonly status: "not_found" };

function findPaneInNode(node: LayoutNode, paneId: string): LayoutNode | undefined {
  if (node.type === "block") return node.id === paneId ? node : undefined;
  if (node.type !== "row" && node.type !== "column") return undefined;
  for (const child of node.children ?? []) {
    const matched = findPaneInNode(child, paneId);
    if (matched) return matched;
  }
  return undefined;
}

/**
 * 结合恢复后的共享目录与共享布局核对结果未知的创建终端请求（SIGO-260）：
 * 1. 目标 `paneId` 已出现在共享布局中 -> `found_in_layout`（可直接打开，不再重发）；
 * 2. 目标 `core` 共享目录中出现发起前不存在的新终端 -> `found_in_directory`（`terminal.run` 已生效，阻止重复创建）；
 * 3. 连接尚未恢复或未拿到进入结果未知后的新鲜目录快照 -> `checking`；
 * 4. 恢复并同步新目录快照后仍无匹配 -> `not_found`（由用户决定是否重试）。
 */
export function reconcileTerminalCreation(
  pending: PendingTerminalCreation,
  input: {
    directoryCore: TerminalDirectory["cores"][number] | undefined;
    layout: LayoutView | undefined;
    coreStatus: LocalCoreStatus | undefined;
    directorySyncedAfterUnknown: boolean;
  },
): TerminalCreationReconciliation {
  for (const space of input.layout?.value?.spaces ?? []) {
    if (space.id !== pending.spaceId) continue;
    for (const tab of space.tabs) {
      const pane = findPaneInNode(tab.root, pending.paneId);
      if (pane) {
        return {
          status: "found_in_layout",
          paneId: pending.paneId,
          tabId: tab.id,
          address: pane.content?.terminal,
        };
      }
    }
  }

  const known = new Set(pending.knownAddresses);
  const added = (input.directoryCore?.terminals ?? []).filter(
    (terminal) => !known.has(terminal.address),
  );
  if (added.length > 0) {
    const matched =
      (pending.name
        ? added.find(
            (terminal) => terminal.title === pending.name || terminal.name === pending.name,
          )
        : undefined) ??
      added.find((terminal) => terminal.state === "live") ??
      added[0];
    if (matched) {
      return {
        status: "found_in_directory",
        address: matched.address,
        title: matched.title || matched.name || matched.address,
      };
    }
  }

  const connected = !input.coreStatus || input.coreStatus.state === "connected";
  const fresh =
    (!input.coreStatus || input.coreStatus.freshness === "fresh") &&
    (!input.directoryCore?.freshness || input.directoryCore.freshness === "fresh");
  if (!connected || !fresh || !input.directorySyncedAfterUnknown) {
    return { status: "checking" };
  }
  return { status: "not_found" };
}

/**
 * 拦截迟到的旧创建回执：只有当前仍是同一请求、未转入结果未知核对且会话代次未推进时才接受回执。
 */
export function shouldAcceptCreateReceipt(
  activeRequestSeq: number,
  receiptRequestSeq: number,
  activeGeneration: number | undefined,
  startedGeneration: number | undefined,
  hasPendingUnknown: boolean,
): boolean {
  if (receiptRequestSeq !== activeRequestSeq) return false;
  if (hasPendingUnknown) return false;
  if (
    startedGeneration !== undefined &&
    activeGeneration !== undefined &&
    activeGeneration !== startedGeneration
  ) {
    return false;
  }
  return true;
}

import type { InboxEntry, TerminalDirectory } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";
import { GitBranch, Plus } from "lucide-react";
import { Fragment, useState } from "react";

import { computerSpaces } from "./computer-spaces.ts";
import { CreateSpaceDialog } from "./create-space.tsx";
import { layoutQuery } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { SpaceTile, StatusDot, statusLabel } from "./ui/index.ts";
import { navigate, spaceHref } from "./workbench-route.ts";
import { spaceWorktrees } from "./worktree-rows.ts";

// 侧栏 Spaces 段的一个电脑分组（Main 画板）：组头是在线点、电脑名和 `+`，下面是这台电脑上各 core 的 Space 合并列表。
// 跨电脑（F6）之前只有本机这一组；目录能读到就说明这台电脑在线。

type Selection = { coreId: string; spaceId: string };

export function ComputerSpaces({
  directory,
  selected,
  selectsFirst,
  entries,
}: {
  directory: TerminalDirectory;
  selected: Selection | undefined;
  /** 目录页没选过 Space 时，主区显示第一个 core 的第一个 Space，侧栏也把它标为选中。 */
  selectsFirst: boolean;
  /** 当前 Inbox 条目：worktree 子行的状态点按终端 cwd 取最高的 agent 状态。 */
  entries: readonly InboxEntry[];
}) {
  const { environmentId, cores } = directory;
  const layouts = useQueries({
    queries: cores.map(({ coreId }) => layoutQuery(environmentId, coreId)),
  });
  const [creating, setCreating] = useState(false);
  const spaces = computerSpaces(
    cores,
    layouts.map(({ data }) => data),
  );
  const first = spaces.find(({ coreId }) => coreId === cores[0]?.coreId);
  const shown =
    (selected &&
      spaces.find(
        ({ coreId, spaceId }) => coreId === selected.coreId && spaceId === selected.spaceId,
      )) ||
    (selectsFirst ? first : undefined);
  const name = directory.name || "这台电脑";
  const loaded = layouts.every(({ data }) => data);
  return (
    <section aria-label={name} data-slot="computer-spaces" className="flex flex-col gap-px">
      {/* 组头吸顶：Space 多、段内滚动时 `+` 仍在手边。 */}
      <div className="sticky top-0 z-10 flex h-5.5 flex-none items-center gap-1.5 bg-sidebar pr-1 pl-2 text-caption font-medium text-text-3">
        <StatusDot status="done" variant="dot" title="在线" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <button
          type="button"
          aria-label="在这台机器新建 Space"
          disabled={cores.length === 0}
          onClick={() => setCreating(true)}
          className="grid size-5 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-text-3 hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Plus aria-hidden="true" className="size-3" />
        </button>
      </div>
      {loaded && spaces.length === 0 && (
        <p className="m-0 px-2 text-body-sm text-text-3">还没有 Space</p>
      )}
      {spaces.map((space) => {
        const current = space === shown;
        // 「N 个 worktree」只在非当前 Space 行保留；当前 Space 改用下面的子行展开（Main 画板）。
        const branch = current ? space.repository?.branch : space.repository?.label;
        const worktrees =
          current && space.repository
            ? spaceWorktrees(space.repository.worktrees, entries, {
                environmentId,
                coreId: space.coreId,
              })
            : [];
        return (
          <Fragment key={`${space.coreId}/${space.spaceId}`}>
            <button
              type="button"
              aria-pressed={current}
              onClick={() => navigate(environmentHref(spaceHref(space.coreId, space.spaceId)))}
              data-slot="space-row"
              className="flex h-row-dense items-center gap-2 rounded-control border-0 bg-transparent px-2 text-left text-body text-foreground hover:bg-hover aria-pressed:bg-selected"
            >
              <SpaceTile name={space.name} />
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="truncate font-medium">{space.name}</span>
                {space.core && (
                  <span data-slot="space-core" className="flex-none text-caption text-text-3">
                    {space.core}
                  </span>
                )}
                {branch && (
                  <span
                    data-slot="space-branch"
                    className="min-w-0 truncate text-caption text-text-3"
                  >
                    {branch}
                  </span>
                )}
              </span>
              {space.repository?.behind && (
                <span
                  data-slot="space-behind"
                  title="落后远端"
                  className="flex-none font-mono text-caption text-status-attention"
                >
                  ↓{space.repository.behind}
                </span>
              )}
            </button>
            {worktrees.length > 0 && (
              <div
                role="list"
                aria-label={`${space.name} 的 worktree`}
                data-slot="space-worktrees"
                className="flex flex-col gap-px"
              >
                {worktrees.map((worktree) => (
                  <div
                    key={worktree.path}
                    role="listitem"
                    data-slot="worktree-row"
                    className="flex h-6.5 items-center gap-2 rounded-control pr-2 pl-8.5 text-body-sm text-muted-foreground"
                  >
                    <GitBranch aria-hidden="true" className="size-3 flex-none text-text-3" />
                    <span data-slot="worktree-name" className="flex-none">
                      {worktree.name}
                    </span>
                    <span
                      data-slot="worktree-branch"
                      className="min-w-0 flex-1 truncate text-caption text-text-3"
                    >
                      {worktree.branch}
                    </span>
                    {worktree.status && (
                      <>
                        <StatusDot status={worktree.status} variant="dot" />
                        <span className="sr-only">{statusLabel(worktree.status)}</span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Fragment>
        );
      })}
      {creating && cores.length > 0 && (
        <CreateSpaceDialog
          environmentId={environmentId}
          cores={cores}
          initialCore={shown?.coreId ?? cores[0]?.coreId}
          suggestedName={`Space ${spaces.length + 1}`}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}

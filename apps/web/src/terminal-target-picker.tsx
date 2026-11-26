import { ChevronDown } from "lucide-react";

import type { TerminalTarget } from "./new-terminal.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  SpaceTile,
} from "./ui/index.ts";

/** 「在哪里」：画板的面包屑按钮（电脑 / Space / worktree 分支），点开按 Space 列出各工作树。 */
export function TargetPicker({
  labelledBy,
  computer,
  targets,
  target,
  onChoose,
}: {
  labelledBy: string;
  computer: string;
  targets: readonly TerminalTarget[];
  target: TerminalTarget | undefined;
  onChoose: (key: string) => void;
}) {
  const spaces = [...new Set(targets.map(({ coreId, spaceId }) => `${coreId}\n${spaceId}`))];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-labelledby={labelledBy}
        disabled={!target}
        className="flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-input bg-card px-2.5 text-left whitespace-nowrap text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-60"
      >
        <span className="max-w-40 min-w-0 truncate text-body-sm text-text-3">{computer}</span>
        {target && (
          <>
            <span className="text-text-3">/</span>
            <SpaceTile name={target.spaceName} />
            <span data-slot="target-space" className="min-w-0 truncate font-medium">
              {target.spaceName}
            </span>
            <span className="text-text-3">/</span>
            <span data-slot="target-worktree" className="flex-none font-medium">
              {target.worktreeName ?? "主目录"}
            </span>
          </>
        )}
        <span className="min-w-0 flex-1 truncate text-body-sm text-text-3">{target?.branch}</span>
        <ChevronDown aria-hidden="true" className="size-3 flex-none text-text-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
        <DropdownMenuRadioGroup value={target?.key ?? ""} onValueChange={onChoose}>
          {spaces.map((space) => {
            const items = targets.filter(
              ({ coreId, spaceId }) => `${coreId}\n${spaceId}` === space,
            );
            const [first] = items;
            if (!first) return null;
            return (
              <div key={space}>
                <DropdownMenuLabel className="flex items-center gap-2">
                  <SpaceTile name={first.spaceName} />
                  {first.spaceName}
                </DropdownMenuLabel>
                {items.map((item) => (
                  <DropdownMenuRadioItem key={item.key} value={item.key}>
                    <span className="font-medium">{item.worktreeName ?? "主目录"}</span>
                    {item.branch && <span className="text-text-3">{item.branch}</span>}
                  </DropdownMenuRadioItem>
                ))}
              </div>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

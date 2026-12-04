import { ChevronDown } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../ui/index.ts";
import type { Computer } from "./computers.ts";

// MainCards 画板 Spaces 段头右侧的「全部电脑」下拉：选项是「全部电脑」和账号下每一台电脑。
// 选中一台后 Inbox、Spaces 和 ⌘K 只看那台；未登录时不显示（只有本机）。

export function ComputerFilter({
  computers,
  filter,
  onChange,
}: {
  computers: readonly Computer[];
  /** `all` 或某台电脑的环境 id。 */
  filter: string;
  onChange: (filter: string) => void;
}) {
  const chosen = computers.find(({ environmentId }) => environmentId === filter);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Filter by computer"
        data-slot="computer-filter"
        className="flex h-5.5 max-w-32 flex-none cursor-pointer items-center gap-1 rounded-tile border-0 bg-transparent px-1.5 text-caption text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <span className="min-w-0 truncate">{chosen?.name ?? "All computers"}</span>
        <ChevronDown aria-hidden="true" className="size-2.5 flex-none" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={chosen ? filter : "all"} onValueChange={onChange}>
          <DropdownMenuRadioItem value="all">All computers</DropdownMenuRadioItem>
          {computers.map(({ environmentId, name }) => (
            <DropdownMenuRadioItem key={environmentId} value={environmentId}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

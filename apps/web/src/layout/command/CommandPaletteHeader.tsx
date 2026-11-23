// ⌘K 顶部输入行：搜索框 + Esc 提示。
import { useLingui } from "@lingui/react/macro";

import { CommandInput } from "@sigla/uikit/ui/command";
import { Kbd } from "@sigla/uikit/ui/kbd";

export function CommandPaletteHeader({
  query,
  onQueryChange,
}: {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex h-14 shrink-0 items-center border-b pr-3 [&_svg]:size-[18px] [&>[data-slot=command-input-wrapper]]:h-full [&>[data-slot=command-input-wrapper]]:flex-1 [&>[data-slot=command-input-wrapper]]:border-b-0">
      <CommandInput
        value={query}
        onValueChange={onQueryChange}
        placeholder={t`Search markets, traders, pages and actions`}
        aria-label={t`Search markets, traders, pages and actions`}
        data-testid="command-input"
        className="text-title h-14"
      />
      <Kbd>{"Esc"}</Kbd>
    </div>
  );
}

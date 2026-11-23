/** MarketSelector 搜索与 Strict / All 控件。 */
import { Trans, useLingui } from "@lingui/react/macro";

import { FlatToggleGroup } from "@sigla/uikit/ui/flat";
import { ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

interface SymbolFilterBarProps {
  readonly keyword: string;
  readonly setKeyword: (keyword: string) => void;
  readonly isStrict: boolean;
  readonly setIsStrict: (value: boolean) => void;
  readonly showStrict: boolean;
}

function focusSearchInput(input: HTMLInputElement | null) {
  input?.focus();
}

export function SymbolFilterBar({
  keyword,
  setKeyword,
  isStrict,
  setIsStrict,
  showStrict,
}: SymbolFilterBarProps) {
  const { t } = useLingui();

  return (
    <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
      <div className="bg-fill rounded-container flex h-9 min-w-0 flex-1 items-center gap-2 px-3">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-muted-foreground shrink-0"
          aria-hidden="true"
        >
          <circle cx="7" cy="7" r="5" />
          <path d="M14 14L11 11" strokeLinecap="round" />
        </svg>
        {/* eslint-disable-next-line no-restricted-syntax -- 搜索胶囊已是 h-9 填充井。Input bare 默认仍是 md 高 40px（xs 才是 h-4），并带 focus 边；贴进胶囊就要把高度和 focus 边盖掉。不新造尺寸 */}
        <input
          ref={focusSearchInput}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder={t`Search markets`}
          className="placeholder:text-muted-foreground text-foreground text-label h-full min-w-0 flex-1 bg-transparent outline-none"
          data-testid="symbol-selector-search"
        />
      </div>
      {showStrict ? (
        <FlatToggleGroup
          type="single"
          value={isStrict ? "strict" : "all"}
          onValueChange={(value) => {
            if (value) setIsStrict(value === "strict");
          }}
          variant="outline"
          size="sm"
        >
          <ToggleGroupItem value="strict" data-testid="market-strict-strict">
            <Trans>Strict</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="all" data-testid="market-strict-all">
            <Trans>All</Trans>
          </ToggleGroupItem>
        </FlatToggleGroup>
      ) : null}
    </div>
  );
}

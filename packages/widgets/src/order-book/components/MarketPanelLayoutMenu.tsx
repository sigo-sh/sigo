import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MoreHorizontal } from "lucide-react";

import type { MarketPanelLayout } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

interface MarketPanelLayoutMenuProps {
  readonly layout: MarketPanelLayout;
  readonly onLayoutChange: (layout: MarketPanelLayout) => void;
  /** 窗口不足 1440：Stacked / Large 置灰并给出原因（稿 `obNarrow`）。 */
  readonly wideLayoutsDisabled?: boolean | undefined;
}

function isMarketPanelLayout(value: string): value is MarketPanelLayout {
  return value === "tab" || value === "stacked" || value === "large";
}

export function MarketPanelLayoutMenu({
  layout,
  onLayoutChange,
  wideLayoutsDisabled = false,
}: MarketPanelLayoutMenuProps): JSX.Element {
  const { t } = useLingui();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          aria-label={t`Market panel layout`}
          data-testid="market-panel-layout-menu"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end" className="min-w-30">
        <DropdownMenuGroup>
          <DropdownMenuRadioGroup
            value={layout}
            onValueChange={(value) => {
              if (isMarketPanelLayout(value)) onLayoutChange(value);
            }}
          >
            <DropdownMenuRadioItem value="tab" data-testid="market-panel-layout-tab">
              <Trans>Tab</Trans>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              value="stacked"
              disabled={wideLayoutsDisabled}
              data-testid="market-panel-layout-stacked"
            >
              <Trans>Stacked</Trans>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              value="large"
              disabled={wideLayoutsDisabled}
              data-testid="market-panel-layout-large"
            >
              <Trans>Large</Trans>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {wideLayoutsDisabled && (
          <p
            data-testid="market-panel-layout-narrow-hint"
            className="text-muted-foreground border-border text-label mt-1 max-w-40 border-t px-2 pt-1.5 pb-0.5"
          >
            <Trans>Stacked and Large need a window at least 1440px wide.</Trans>
          </p>
        )}
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}

import type { JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { FlatButton } from "@sigla/uikit/ui/flat";

interface MarketNavigationButtonProps {
  readonly displayName: string;
  /** 挂单方向：稿 Open Orders 的 Coin 列按买卖着涨跌色、700 字重；缺省 = 不着色（Funding History 无方向）。 */
  readonly tone?: "long" | "short" | undefined;
  readonly onSelect: () => void;
}

function marketNavigationLabel(i18n: I18n, displayName: string): string {
  return i18n._(msg`Switch to ${displayName}`);
}

/** 表格市场单元格的 canonical 切市场入口（纯文字钮，色 / 字重同 Positions 的币种按钮）。 */
export function MarketNavigationButton({
  displayName,
  tone,
  onSelect,
}: MarketNavigationButtonProps): JSX.Element {
  const { i18n } = useLingui();

  return (
    <FlatButton
      variant="ghost"
      size="small"
      aria-label={marketNavigationLabel(i18n, displayName)}
      className={cn(
        "h-auto p-0 font-bold hover:bg-transparent",
        tone === "long" && "text-long",
        tone === "short" && "text-short",
      )}
      onClick={onSelect}
    >
      {displayName}
    </FlatButton>
  );
}
